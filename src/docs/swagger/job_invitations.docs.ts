/**
 * @openapi
 * components:
 *   schemas:
 *     JobInvitation:
 *       type: object
 *       properties:
 *         id:
 *           type: integer
 *           example: 1
 *         job_id:
 *           type: integer
 *           example: 42
 *         company_id:
 *           type: integer
 *           example: 5
 *         employer_id:
 *           type: integer
 *           example: 12
 *         student_user_id:
 *           type: integer
 *           example: 11
 *         message:
 *           type: string
 *           nullable: true
 *           example: "Hi, your profile is a great match for our Backend Intern position."
 *         status:
 *           type: string
 *           enum: [pending, accepted, declined, cancelled]
 *           example: pending
 *         responded_at:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         created_at:
 *           type: string
 *           format: date-time
 *         updated_at:
 *           type: string
 *           format: date-time
 *     CreateJobInvitationRequest:
 *       type: object
 *       required:
 *         - job_id
 *         - student_user_id
 *       properties:
 *         job_id:
 *           type: integer
 *           example: 42
 *         student_user_id:
 *           type: integer
 *           example: 11
 *         message:
 *           type: string
 *           maxLength: 1000
 *           example: "We would love to discuss this internship opportunity with you."
 *     RespondJobInvitationRequest:
 *       type: object
 *       required:
 *         - status
 *       properties:
 *         status:
 *           type: string
 *           enum: [accepted, declined]
 *           example: accepted
 *
 * tags:
 *   - name: Job Invitations
 *     description: Endpoints for inviting candidates to apply and managing invitation responses
 *
 * /api/invitations:
 *   post:
 *     summary: Invite a candidate to apply for a job
 *     tags: [Job Invitations]
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/CreateJobInvitationRequest'
 *     responses:
 *       201:
 *         description: Invitation created successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/JobInvitation'
 *       400:
 *         description: Candidate already applied, job is not approved, or job has expired
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - employer does not own this job
 *       404:
 *         description: Job or student profile not found
 *       409:
 *         description: Active invitation already exists for this candidate and job
 *       429:
 *         description: >
 *           The company already sent MAX_DAILY_INVITATIONS_PER_COMPANY invitations (default 30) in the last 24 hours
 *           (cancelled invitations count too)
 *
 * /api/invitations/company:
 *   get:
 *     summary: List invitations sent by the employer's company
 *     tags: [Job Invitations]
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: query
 *         name: job_id
 *         schema:
 *           type: integer
 *         description: Filter by job ID
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *           enum: [pending, accepted, declined, cancelled]
 *         description: Filter by invitation status
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 10
 *       - in: query
 *         name: order
 *         schema:
 *           type: string
 *           enum: [asc, desc]
 *           default: desc
 *     responses:
 *       200:
 *         description: Paginated list of company invitations
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - Employer role required
 *
 * /api/invitations/student:
 *   get:
 *     summary: List invitations received by the authenticated student
 *     tags: [Job Invitations]
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: query
 *         name: status
 *         schema:
 *           type: string
 *           enum: [pending, accepted, declined, cancelled]
 *         description: Filter by invitation status
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 10
 *       - in: query
 *         name: order
 *         schema:
 *           type: string
 *           enum: [asc, desc]
 *           default: desc
 *     responses:
 *       200:
 *         description: Paginated list of student invitations
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - Student role required
 *
 * /api/invitations/{id}/respond:
 *   patch:
 *     summary: Respond to a job invitation (accept or decline)
 *     tags: [Job Invitations]
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *         description: Invitation ID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/RespondJobInvitationRequest'
 *     responses:
 *       200:
 *         description: Invitation response recorded successfully
 *       400:
 *         description: Invitation is no longer pending or job is no longer open for acceptance
 *       403:
 *         description: Forbidden - invitation does not belong to the current student
 *       404:
 *         description: Invitation not found
 *       409:
 *         description: Concurrent state change — invitation is no longer pending
 *
 * /api/invitations/{id}:
 *   delete:
 *     summary: Cancel a pending job invitation
 *     tags: [Job Invitations]
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *         description: Invitation ID
 *     responses:
 *       200:
 *         description: Invitation cancelled successfully
 *       400:
 *         description: Invitation is no longer pending
 *       403:
 *         description: Forbidden - invitation does not belong to the employer's company
 *       404:
 *         description: Invitation not found
 *       409:
 *         description: Concurrent state change — invitation is no longer pending
 *
 * /api/recommendations/students/{jobId}:
 *   get:
 *     summary: Get recommended candidates for a job with invitation status
 *     tags: [Job Invitations]
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: jobId
 *         required: true
 *         schema:
 *           type: integer
 *         description: Job ID
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 20
 *         description: Maximum number of matching students to return
 *       - in: query
 *         name: excludeApplied
 *         schema:
 *           type: boolean
 *           default: true
 *         description: Exclude students who have already applied to this job
 *     responses:
 *       200:
 *         description: List of recommended students with match_score, match_percentage, is_applied, is_invited (true only for pending or accepted invitations), and invitation_status (includes declined)
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - employer does not own this job
 *       404:
 *         description: Job not found
 */
