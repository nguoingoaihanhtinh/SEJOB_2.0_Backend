import {
  createInvitationSchema,
  queryInvitationSchema,
  respondInvitationSchema,
} from "@/dtos/invitation/Invitation.dto";
import jobInvitationsService from "@/services/job_invitations.service";
import { BadRequestError, UnauthorizedError } from "@/utils/errors";
import { MessageUtil } from "@/utils/MessageUtil";
import validate from "@/utils/validate";
import { Request, Response } from "express";

function getAuthenticatedUserId(req: Request): number {
  const userId = req.user?.userId;
  if (!userId) {
    throw new UnauthorizedError({ message: MessageUtil.get("UNAUTHORIZED") });
  }
  return userId;
}

function parsePositiveId(rawId: string | string[] | undefined, errorMessageKey: string): number {
  const idValue = Array.isArray(rawId) ? rawId[0] : rawId;
  const parsed = Number(idValue);
  if (!idValue || !Number.isInteger(parsed) || parsed <= 0) {
    throw new BadRequestError({ message: MessageUtil.get(errorMessageKey) });
  }
  return parsed;
}

export async function createInvitation(req: Request, res: Response) {
  const employerUserId = getAuthenticatedUserId(req);
  const dto = validate.schema_validate(createInvitationSchema, req.body);

  const invitation = await jobInvitationsService.inviteCandidate(employerUserId, dto);

  res.status(201).json({
    success: true,
    data: invitation,
  });
}

export async function getCompanyInvitations(req: Request, res: Response) {
  const employerUserId = getAuthenticatedUserId(req);
  const query = validate.schema_validate(queryInvitationSchema, req.query);

  const result = await jobInvitationsService.getCompanyInvitations(employerUserId, query);

  res.status(200).json({
    success: true,
    ...result,
  });
}

export async function getStudentInvitations(req: Request, res: Response) {
  const studentUserId = getAuthenticatedUserId(req);
  const query = validate.schema_validate(queryInvitationSchema, req.query);

  const result = await jobInvitationsService.getStudentInvitations(studentUserId, query);

  res.status(200).json({
    success: true,
    ...result,
  });
}

export async function respondToInvitation(req: Request, res: Response) {
  const studentUserId = getAuthenticatedUserId(req);
  const invitationId = parsePositiveId(req.params.id, "INVALID_INVITATION_ID");
  const { status } = validate.schema_validate(respondInvitationSchema, req.body);

  const invitation = await jobInvitationsService.respondToInvitation(studentUserId, invitationId, status);

  res.status(200).json({
    success: true,
    data: invitation,
  });
}

export async function cancelInvitation(req: Request, res: Response) {
  const employerUserId = getAuthenticatedUserId(req);
  const invitationId = parsePositiveId(req.params.id, "INVALID_INVITATION_ID");

  const invitation = await jobInvitationsService.cancelInvitation(employerUserId, invitationId);

  res.status(200).json({
    success: true,
    data: invitation,
  });
}
