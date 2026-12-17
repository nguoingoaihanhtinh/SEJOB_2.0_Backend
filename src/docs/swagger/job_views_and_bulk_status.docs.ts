/**
 * @openapi
 * /api/jobs/{id}/views:
 *   post:
 *     summary: Count one view of a job page
 *     description: >
 *       Public; sign-in is optional (an access_token cookie or Bearer token identifies the viewer).
 *       Only views of Approved jobs by students or anonymous visitors are counted. A repeat view by the same
 *       viewer (user id, hashed IP or session_key) within 30 minutes is not counted.
 *     tags: [Jobs]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               session_key:
 *                 type: string
 *                 pattern: '^[A-Za-z0-9_-]{8,64}$'
 *                 description: Optional anonymous key the client keeps per browser, used only to de-duplicate views
 *     responses:
 *       200:
 *         description: Request handled
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     counted:
 *                       type: boolean
 *                       description: False for duplicates, closed jobs and employer/admin viewers
 *       400:
 *         description: Invalid job ID
 *       404:
 *         description: Job not found
 *
 * /api/applications/company/bulk-status:
 *   patch:
 *     summary: Change the status of several applications at once (Kanban)
 *     description: >
 *       Employer only. Every application is checked on its own: it must belong to the employer's company and the
 *       move must be allowed from its current status. Valid ones are updated (status history row + notification,
 *       as for PUT /api/applications/company/{id}); the others are listed in `failed`.
 *     tags: [Applications]
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [application_ids, status]
 *             properties:
 *               application_ids:
 *                 type: array
 *                 minItems: 1
 *                 maxItems: 50
 *                 uniqueItems: true
 *                 items:
 *                   type: integer
 *               status:
 *                 type: string
 *                 enum: [Applied, Viewed, Shortlisted, Interview_Scheduled, Offered, Hired, Rejected, Cancelled]
 *               feedback:
 *                 type: string
 *               interview_time:
 *                 type: string
 *                 format: date-time
 *                 description: Required when status is Interview_Scheduled
 *               interview_location:
 *                 type: string
 *                 description: Required when status is Interview_Scheduled
 *               offered_salary:
 *                 type: string
 *                 description: Required when status is Offered
 *     responses:
 *       200:
 *         description: Processed; some applications may have failed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     status:
 *                       type: string
 *                     updated:
 *                       type: array
 *                       items:
 *                         type: integer
 *                     failed:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: integer
 *                           reason:
 *                             type: string
 *       400:
 *         description: Invalid body, or interview/offer details missing for the target status
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Not an employer
 */
export {};
