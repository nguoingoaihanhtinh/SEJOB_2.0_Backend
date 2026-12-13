/**
 * @openapi
 * tags:
 *   - name: Admin Student Import
 *     description: Bulk import faculty students from Excel/CSV and auto-provision Student accounts
 *
 * /api/admin/students/import/template:
 *   get:
 *     summary: Download sample Excel template for student import
 *     tags: [Admin Student Import]
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Sample .xlsx template file download
 *         content:
 *           application/vnd.openxmlformats-officedocument.spreadsheetml.sheet:
 *             schema:
 *               type: string
 *               format: binary
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - Admin access required
 *
 * /api/admin/students/import:
 *   post:
 *     summary: Import UIT students (@gm.uit.edu.vn) from Excel/CSV and generate temporary passwords
 *     tags: [Admin Student Import]
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: query
 *         name: format
 *         schema:
 *           type: string
 *           enum: [json, xlsx]
 *           default: json
 *         description: Return JSON report (with base64 Excel) or download the .xlsx result file directly
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required:
 *               - file
 *             properties:
 *               file:
 *                 type: string
 *                 format: binary
 *                 description: Excel (.xlsx) or CSV (.csv) file containing up to 500 student rows
 *     responses:
 *       200:
 *         description: Import completed with per-row status and temporary passwords for newly created accounts
 *       400:
 *         description: Missing file, unsupported file type, invalid spreadsheet, empty data, or row limit exceeded (max 500)
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - Admin access required
 */
