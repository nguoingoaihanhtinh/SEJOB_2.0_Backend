import studentService from "@/services/student.service";
import convert from "@/utils/convert";
import { BadRequestError, ForbiddenError, NotFoundError } from "@/utils/errors";
import { Request, Response } from "express-serve-static-core";
import _ from "lodash";
import { MessageUtil } from "@/utils/MessageUtil";
import { normalizeSearchKeyword } from "@/utils/search-input";

export async function getStudents(req: Request, res: Response) {
    const { page, limit, is_active, opportunity } = req.query;

    // Explicit params only: passing req.query through let callers set `fields` (and embed other tables).
    const { data: students, pagination } = await studentService.findAll({
        page: _.toInteger(page) || 1,
        limit: Math.min(_.toInteger(limit) || 10, 100),
        student_ids: convert.split(req.query.student_ids as string, ',', Number),
        keyword: normalizeSearchKeyword(req.query.keyword),
        ...(is_active === "true" || is_active === "false" ? { is_active: is_active === "true" } : {}),
        ...(opportunity === "on" || opportunity === "off" ? { opportunity } : {}),
    });

    res.status(200).json({
        success: true,
        data: students,
        pagination,
    });
}

export async function getStudent(req: Request, res: Response) {
    const id = req.params.id;

    if (!id) {
        throw new BadRequestError({ message: MessageUtil.get("MISSING_REQUIRED_PARAM_ID")});
    }

    const student = await studentService.findOne({ student_id: _.toNumber(id) });

    // Students may only read their own profile (phone, date of birth...); admins may read any.
    if (req.user?.role === "Student" && student.user_id !== req.user.userId) {
        throw new NotFoundError({ message: `Student with ID ${id} not found` });
    }

    res.status(200).json({
        success: true,
        data: student,
    });
}

export async function updateStudent(req: Request, res: Response) {
    const { id } = req.params;
    const { studentData } = req.body;

    if (!id) {
        throw new BadRequestError({ message: MessageUtil.get("MISSING_REQUIRED_PARAM_ID") });
    }

    // A student may only update their own student profile (admins may update any).
    if (req.user?.role === "Student") {
        const target = await studentService.findOne({ student_id: _.toNumber(id) });
        if (!target || target.user_id !== req.user.userId) {
            throw new ForbiddenError({ message: MessageUtil.get("FORBIDDEN_UPDATE_OTHER_USER") });
        }
    }

    const student = await studentService.update({
        studentId: _.toNumber(id),
        studentData: studentData,
    });

    res.status(200).json({
        success: true,
        data: student,
    });
}
