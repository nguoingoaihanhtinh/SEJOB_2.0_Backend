/**
 * @openapi
 * tags:
 *   - name: Company Analytics
 *     description: Advanced recruitment analytics and CSV reporting for employers, managers, and admins
 *
 * /api/companies/{id}/stats/advanced:
 *   get:
 *     summary: Get advanced recruitment analytics for a company
 *     tags: [Company Analytics]
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *         description: Company ID
 *       - in: query
 *         name: preset
 *         schema:
 *           type: string
 *           enum: [7d, 30d, 90d, 1y, all]
 *           default: 30d
 *         description: Predefined time range (ignored if from or to is provided)
 *       - in: query
 *         name: from
 *         schema:
 *           type: string
 *           format: date
 *           example: "2026-11-01"
 *         description: Start date (valid calendar date in YYYY-MM-DD format)
 *       - in: query
 *         name: to
 *         schema:
 *           type: string
 *           format: date
 *           example: "2026-12-06"
 *         description: End date (valid calendar date in YYYY-MM-DD format)
 *       - in: query
 *         name: job_id
 *         schema:
 *           type: integer
 *         description: Filter analytics for a specific job ID
 *       - in: query
 *         name: group_by
 *         schema:
 *           type: string
 *           enum: [day, week, month]
 *         description: Timeline aggregation bucket size
 *     responses:
 *       200:
 *         description: >
 *           Advanced recruitment statistics. overview (incl. viewsCount, viewToApplyRate, averageTimeToHireHours from
 *           the status history, growth.viewsPercent); funnel = cumulative stages (applications that ever reached each
 *           stage, with conversionFromPrevious); statusBreakdown = applications currently in each status;
 *           invitations; timeline buckets {period, views, applications, hired, invitations} (only periods with data);
 *           jobPerformance (incl. viewsCount, viewToApplyRate).
 *       400:
 *         description: Invalid company ID or query parameters
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - employer does not own this company
 *       404:
 *         description: Company not found
 *
 * /api/companies/{id}/stats/advanced/export:
 *   get:
 *     summary: Export per-job recruitment performance statistics as CSV
 *     tags: [Company Analytics]
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *         description: Company ID
 *       - in: query
 *         name: preset
 *         schema:
 *           type: string
 *           enum: [7d, 30d, 90d, 1y, all]
 *           default: 30d
 *       - in: query
 *         name: from
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: to
 *         schema:
 *           type: string
 *           format: date
 *       - in: query
 *         name: job_id
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: UTF-8 BOM CSV file download containing job performance metrics
 *         content:
 *           text/csv:
 *             schema:
 *               type: string
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - employer does not own this company
 *       404:
 *         description: Company not found
 */
