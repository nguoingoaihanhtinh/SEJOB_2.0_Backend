/**
 * @openapi
 * /api/applications/company/list:
 *   get:
 *     summary: List the employer's applications (search, tag and stage filters)
 *     tags: [Applications]
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - { in: query, name: job_id, schema: { type: integer } }
 *       - { in: query, name: statuses, schema: { type: string }, description: Comma-separated statuses }
 *       - { in: query, name: keyword, schema: { type: string }, description: Matches applicant name, email or phone }
 *       - { in: query, name: tag, schema: { type: string } }
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 10, maximum: 200 } }
 *     responses:
 *       200:
 *         description: Applications, each with `tags` (string[]) and `notes_count` (after migration 013)
 *
 * /api/applications/company/tags:
 *   get:
 *     summary: Tags the employer's company uses, most used first
 *     tags: [Applications]
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: "[{ tag, count }]"
 *
 * /api/applications/company/{id}/tags:
 *   put:
 *     summary: Replace the tags of an application
 *     description: Tags are lower-cased, de-duplicated and limited to 10 tags of 30 characters.
 *     tags: [Applications]
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [tags]
 *             properties:
 *               tags:
 *                 type: array
 *                 items: { type: string }
 *     responses:
 *       200:
 *         description: "{ id, tags }"
 *       404:
 *         description: Not an application of the employer's company
 *
 * /api/applications/company/{id}/notes:
 *   get:
 *     summary: Internal notes on an application (never shown to the student)
 *     tags: [Applications]
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *     responses:
 *       200:
 *         description: Notes, newest first, with their author
 *       404:
 *         description: Not an application of the employer's company
 *   post:
 *     summary: Add an internal note
 *     tags: [Applications]
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [content]
 *             properties:
 *               content: { type: string, minLength: 1, maxLength: 2000 }
 *     responses:
 *       201:
 *         description: The created note
 *
 * /api/applications/company/{id}/notes/{noteId}:
 *   delete:
 *     summary: Delete an internal note
 *     tags: [Applications]
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *       - { in: path, name: noteId, required: true, schema: { type: integer } }
 *     responses:
 *       200:
 *         description: Deleted
 *       404:
 *         description: Note not found for this application
 *
 * /api/students:
 *   get:
 *     summary: List students (admin)
 *     tags: [Students]
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - { in: query, name: keyword, schema: { type: string }, description: First name, last name or email }
 *       - { in: query, name: is_active, schema: { type: string, enum: ["true", "false"] } }
 *       - { in: query, name: opportunity, schema: { type: string, enum: ["on", "off"] }, description: Open for opportunities or not }
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 10, maximum: 100 } }
 *     responses:
 *       200:
 *         description: Students with their user account, newest first
 */
export {};
