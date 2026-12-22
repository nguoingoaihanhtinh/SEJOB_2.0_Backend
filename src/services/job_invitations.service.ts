import { supabase } from "@/config/supabase";
import { CreateInvitationDTO, QueryInvitationDTO } from "@/dtos/invitation/Invitation.dto";
import ApplicationRepository from "@/repositories/application.repository";
import companyRepository, { CompanySummary } from "@/repositories/company.repository";
import { JobRepository } from "@/repositories/job.repository";
import jobInvitationsRepository, { JobInvitationWithRelations } from "@/repositories/job_invitations.repository";
import { StudentRepository } from "@/repositories/student.repository";
import { MediaService } from "@/services/media.service";
import { NotificationService } from "@/services/notifications.service";
import { Application, InvitationStatus, JobInvitation, NotificationType } from "@/types/common";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError, TooManyRequestsError } from "@/utils/errors";
import logger from "@/utils/logger";
import { MessageUtil } from "@/utils/MessageUtil";
import path from "path";

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DAILY_INVITATION_LIMIT = 30;

/** MAX_DAILY_INVITATIONS_PER_COMPANY from env (positive integer), else the default. */
export function getDailyInvitationLimit(raw: string | undefined = process.env.MAX_DAILY_INVITATIONS_PER_COMPANY): number {
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_DAILY_INVITATION_LIMIT;
}

function ensureJobOpenForInvitation(status: string | null | undefined, jobDeadline: string | null | undefined): void {
  if (status !== "Approved") {
    throw new BadRequestError({ message: MessageUtil.get("JOB_NOT_OPEN_FOR_INVITATION") });
  }
  if (jobDeadline) {
    const deadlineMs = new Date(jobDeadline).getTime();
    if (!Number.isNaN(deadlineMs) && deadlineMs < Date.now()) {
      throw new BadRequestError({ message: MessageUtil.get("JOB_NOT_OPEN_FOR_INVITATION") });
    }
  }
}

class JobInvitationsService {
  private readonly jobRepo = new JobRepository();
  private readonly studentRepo = new StudentRepository();
  private readonly notificationService = new NotificationService();

  /**
   * Resolve the company owned by the authenticated employer user.
   */
  async getCompanyByEmployerUserId(employerUserId: number): Promise<CompanySummary> {
    const company = await companyRepository.findSummaryByUserId(employerUserId);
    if (!company) {
      throw new BadRequestError({
        message: MessageUtil.get("COMPANY_PROFILE_IS_REQUIRED_FOR_EMPLOYER_ACCOUNTS"),
      });
    }

    return company;
  }

  /**
   * Send a job application invitation from an employer to a student candidate.
   */
  async inviteCandidate(employerUserId: number, dto: CreateInvitationDTO): Promise<JobInvitation> {
    const company = await this.getCompanyByEmployerUserId(employerUserId);

    const { job } = await this.jobRepo.findOne(dto.job_id);

    if (job.company_id !== company.id) {
      throw new ForbiddenError({ message: MessageUtil.get("FORBIDDEN_JOB_ACCESS") });
    }

    ensureJobOpenForInvitation(job.status, job.job_deadline);

    const student = await this.studentRepo.findOne({ user_id: dto.student_user_id });
    if (!student) {
      throw new NotFoundError({ message: MessageUtil.get("STUDENT_PROFILE_NOT_FOUND") });
    }

    const existingApplication = await ApplicationRepository.findOne({
      user_id: dto.student_user_id,
      job_id: dto.job_id,
    });
    if (existingApplication) {
      throw new BadRequestError({ message: MessageUtil.get("STUDENT_ALREADY_APPLIED") });
    }

    // Anti-spam: at most MAX_DAILY_INVITATIONS_PER_COMPANY invitations per company in any 24 hours.
    const dailyLimit = getDailyInvitationLimit();
    const sentLast24h = await jobInvitationsRepository.countCreatedByCompanySince(
      company.id,
      new Date(Date.now() - DAY_MS).toISOString(),
    );
    if (sentLast24h >= dailyLimit) {
      throw new TooManyRequestsError({
        message: MessageUtil.get("DAILY_INVITATION_LIMIT_REACHED", String(dailyLimit)),
      });
    }

    const existingInvitation = await jobInvitationsRepository.findActiveByJobAndStudent(
      dto.job_id,
      dto.student_user_id,
    );
    if (existingInvitation) {
      throw new ConflictError({ message: MessageUtil.get("INVITATION_ALREADY_EXISTS") });
    }

    const invitation = await jobInvitationsRepository.create({
      job_id: dto.job_id,
      company_id: company.id,
      employer_id: employerUserId,
      student_user_id: dto.student_user_id,
      message: dto.message ?? null,
      status: InvitationStatus.Pending,
    });

    const companyName = company.name || "An employer";
    const jobTitle = job.title || "an open position";
    const baseContent = `${companyName} invited you to apply for "${jobTitle}".`;
    const fullContent = dto.message ? `${baseContent} Message: "${dto.message}"` : baseContent;

    try {
      await this.notificationService.create({
        data: {
          title: "New Job Invitation",
          content: fullContent,
          type: NotificationType.JobInvitationReceived,
          status: "sent",
          sender_id: employerUserId,
          receiver_id: dto.student_user_id,
          data: {
            invitation_id: invitation.id,
            job_id: dto.job_id,
            company_id: company.id,
          },
        },
      });
    } catch (error: unknown) {
      logger.error("Failed to send job invitation notification", {
        invitationId: invitation.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    return invitation;
  }

  /**
   * List invitations sent by the authenticated employer's company.
   */
  async getCompanyInvitations(employerUserId: number, query: QueryInvitationDTO) {
    const company = await this.getCompanyByEmployerUserId(employerUserId);
    return await jobInvitationsRepository.findAll({
      ...query,
      company_id: company.id,
    });
  }

  /**
   * List invitations received by the authenticated student.
   */
  async getStudentInvitations(studentUserId: number, query: QueryInvitationDTO) {
    return await jobInvitationsRepository.findAll({
      ...query,
      student_user_id: studentUserId,
    });
  }

  private async createApplicationFromInvitation(
    invitation: JobInvitationWithRelations,
    studentUserId: number,
    studentName: string,
  ): Promise<Application | null> {
    const existing = await ApplicationRepository.findOne({
      user_id: studentUserId,
      job_id: invitation.job_id,
    });
    if (existing) {
      return existing;
    }

    const student = await this.studentRepo.findOne({ user_id: studentUserId });
    let resumeUrl = "";

    if (student?.id) {
      try {
        const { data: cv, error } = await supabase
          .from("cv")
          .select("filepath")
          .eq("studentid", student.id)
          .maybeSingle();

        if (error) {
          throw error;
        }

        const oldFilename = path.basename(cv?.filepath ?? "");
        if (oldFilename) {
          const { url } = await MediaService.clone(oldFilename);
          resumeUrl = url;
        }
      } catch (error: unknown) {
        logger.warn("Failed to attach student CV when accepting job invitation", {
          invitationId: invitation.id,
          studentUserId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return await ApplicationRepository.create({
      user_id: studentUserId,
      job_id: invitation.job_id,
      company_id: invitation.company_id,
      full_name: studentName,
      email: invitation.student?.email ?? "",
      phone: student?.phone_number ?? "",
      resume_url: resumeUrl,
      status: "Applied",
      additional_information: `Accepted job invitation (#${invitation.id}).`,
    });
  }

  /**
   * Allow a student to accept or decline a pending invitation.
   */
  async respondToInvitation(
    studentUserId: number,
    invitationId: number,
    status: InvitationStatus.Accepted | InvitationStatus.Declined,
  ): Promise<JobInvitation> {
    const invitation = await jobInvitationsRepository.findOne(invitationId);
    if (!invitation) {
      throw new NotFoundError({ message: MessageUtil.get("INVITATION_NOT_FOUND") });
    }

    if (invitation.student_user_id !== studentUserId) {
      throw new ForbiddenError({ message: MessageUtil.get("FORBIDDEN_INVITATION_ACCESS") });
    }

    if (invitation.status !== InvitationStatus.Pending) {
      throw new BadRequestError({ message: MessageUtil.get("INVITATION_ALREADY_RESPONDED") });
    }

    if (status === InvitationStatus.Accepted) {
      ensureJobOpenForInvitation(invitation.jobs?.status, invitation.jobs?.job_deadline);
    }

    const nowIso = new Date().toISOString();
    const updated = await jobInvitationsRepository.updateIfPending(invitationId, {
      status,
      responded_at: nowIso,
      updated_at: nowIso,
    });

    if (!updated) {
      throw new ConflictError({ message: MessageUtil.get("INVITATION_ALREADY_RESPONDED") });
    }

    const studentName =
      [invitation.student?.first_name, invitation.student?.last_name]
        .filter(Boolean)
        .join(" ")
        .trim() || "Candidate";
    const jobTitle = invitation.jobs?.title || `Job #${invitation.job_id}`;
    const actionLabel = status === InvitationStatus.Accepted ? "accepted" : "declined";

    let createdApplication: Application | null = null;
    if (status === InvitationStatus.Accepted) {
      try {
        createdApplication = await this.createApplicationFromInvitation(invitation, studentUserId, studentName);
      } catch (error: unknown) {
        try {
          await jobInvitationsRepository.update(invitationId, {
            status: InvitationStatus.Pending,
            responded_at: null,
            updated_at: new Date().toISOString(),
          });
        } catch (rollbackError: unknown) {
          logger.error("Failed to rollback job invitation status after application creation error", {
            invitationId,
            error: rollbackError instanceof Error ? rollbackError.message : String(rollbackError),
          });
        }
        throw error;
      }
    }

    try {
      await this.notificationService.create({
        data: {
          title: "Job Invitation Response",
          content: `${studentName} ${actionLabel} your invitation for "${jobTitle}".`,
          type: NotificationType.JobInvitationResponded,
          status: "sent",
          sender_id: studentUserId,
          receiver_id: invitation.employer_id,
          data: {
            invitation_id: invitation.id,
            job_id: invitation.job_id,
            status,
            ...(createdApplication?.id ? { application_id: createdApplication.id } : {}),
          },
        },
      });
    } catch (error: unknown) {
      logger.error("Failed to send job invitation response notification", {
        invitationId: invitation.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    return updated;
  }

  /**
   * Allow an employer to cancel a pending invitation.
   */
  async cancelInvitation(employerUserId: number, invitationId: number): Promise<JobInvitation> {
    const company = await this.getCompanyByEmployerUserId(employerUserId);
    const invitation = await jobInvitationsRepository.findOne(invitationId);

    if (!invitation) {
      throw new NotFoundError({ message: MessageUtil.get("INVITATION_NOT_FOUND") });
    }

    if (invitation.company_id !== company.id) {
      throw new ForbiddenError({ message: MessageUtil.get("FORBIDDEN_INVITATION_ACCESS") });
    }

    if (invitation.status !== InvitationStatus.Pending) {
      throw new BadRequestError({ message: MessageUtil.get("INVITATION_ALREADY_RESPONDED") });
    }

    const updated = await jobInvitationsRepository.updateIfPending(invitationId, {
      status: InvitationStatus.Cancelled,
      updated_at: new Date().toISOString(),
    });

    if (!updated) {
      throw new ConflictError({ message: MessageUtil.get("INVITATION_ALREADY_RESPONDED") });
    }

    return updated;
  }
}

export default new JobInvitationsService();
