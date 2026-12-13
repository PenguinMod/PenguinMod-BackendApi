import type { Application } from "express";
import type { Utils } from "../../../../../index";
import { AuthHeaderSchema, requireAuth } from "../../../../../utils/auth";
import {
    makeUsername,
    projectId,
    ProjectId,
    userId,
    UserId,
} from "../../../db/new-types";
import {
    ReportTargetData,
    sendMultiReportLog,
    sendReportLog,
} from "../../../../../utils/logs";
import { RouteConfig } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { ProjectIdSchema, ReportTypeSchema } from "../../../db/types";
import { validate } from "../../../../../utils/validate";

const ErrorMessageSchema = z.object({
    error: z.enum(["User not found", "Project not found"]),
});
type ErrorMessage = z.infer<typeof ErrorMessageSchema>;

export const endpoint = {
    method: "post",
    path: "/api/v1/reports/sendReport",
    summary: "Send report",
    tags: ["Reports"],
    request: {
        body: {
            content: {
                "application/json": {
                    schema: z.object({
                        report: z.string(),
                        target: z.union([
                            z
                                .string()
                                .meta({ description: "Username of a user" }),
                            ProjectIdSchema,
                        ]),
                        type: ReportTypeSchema,
                    }),
                },
            },
        },
        headers: AuthHeaderSchema,
    },
    responses: {
        404: {
            description: "TargetNotFound",
            content: {
                "application/json": {
                    schema: ErrorMessageSchema,
                },
            },
        },
        200: {
            content: {
                "application/json": {
                    schema: z.object({ success: z.literal(true) }),
                },
            },
        },
    },
    security: [{ login: ["token"] }],
} satisfies RouteConfig;

export default function (app: Application, utils: Utils): void {
    app.post(
        endpoint.path,
        ...requireAuth(utils.manager.auth),
        validate(endpoint.request),
        async function (req, res) {
            const username = res.locals.login.username;
            const reporterID = res.locals.login.id;

            const report = res.locals.valid.body.report;
            let target = res.locals.valid.body.target;
            const type = res.locals.valid.body.type;

            let targetID: UserId | ProjectId;

            switch (type) {
                case "user": {
                    const data = await utils.manager.users.getUserData(
                        makeUsername(target),
                    );
                    if (!data) {
                        return res.status(404).json({
                            error: "User not found",
                        } satisfies ErrorMessage);
                    }
                    targetID = data.id;
                    break;
                }
                case "project": {
                    targetID = projectId(target);
                    const meta =
                        await utils.manager.projects.getProjectMetadata(
                            targetID,
                        );
                    if (!meta) {
                        return res.status(404).json({
                            error: "Project not found",
                        } satisfies ErrorMessage);
                    }

                    target = meta.title;
                    break;
                }
            }

            if (
                await utils.manager.reports.hasAlreadyReported(
                    reporterID,
                    targetID,
                )
            ) {
                res.status(200).json({ success: true });

                const server_id = userId("system");
                if (
                    await utils.manager.reports.hasAlreadyReported(
                        server_id,
                        reporterID,
                    )
                ) {
                    return;
                }

                await utils.manager.reports.report(
                    "user",
                    reporterID,
                    `User has sent multiple reports on same ${type}.`,
                    server_id,
                );

                // TODO: investigate whether this actually works correctly or not
                sendMultiReportLog(
                    { username, id: reporterID },
                    {
                        type,
                        name: target,
                        id: targetID,
                    } as ReportTargetData,
                    report,
                );
                return;
            }

            await utils.manager.reports.report(
                type,
                targetID,
                report,
                reporterID,
            );

            sendReportLog(
                username,
                {
                    type,
                    name: target,
                    id: targetID,
                } as ReportTargetData,
                report,
            );

            res.status(200).json({ success: true });
        },
    );
}
