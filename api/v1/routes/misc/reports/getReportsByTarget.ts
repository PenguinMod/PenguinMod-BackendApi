import { Application } from "express";
import { AuthHeaderSchema, requireAuth } from "../../../../../utils/auth";
import { Utils } from "../../../../../index";
import { ProjectId, UserId } from "../../../db/new-types";
import { ReportResponse, ReportResponseSchema } from "./getReports";
import { RouteConfig } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { ProjectIdSchema, UserIdSchema } from "../../../db/types";
import { validate } from "../../../../../utils/validate";

export const endpoint = {
    method: "get",
    path: "/api/v1/reports/getReportsByTarget",
    summary: "Get reports by target",
    description: "Get reports by target, sorted by time of report",
    tags: ["Reports"],
    request: {
        query: z.object({
            page: z.coerce.number().int().min(0).default(0).meta({
                description: "Zero-based page number",
                example: 0,
            }),
            target: z.union([UserIdSchema, ProjectIdSchema]),
        }),
        headers: AuthHeaderSchema,
    },
    responses: {
        404: {
            description: "Target not found",
            content: {
                "application/json": {
                    schema: z.literal("InvalidID"),
                },
            },
        },
        200: {
            content: {
                "application/json": {
                    schema: z.object({
                        reports: z.array(ReportResponseSchema),
                    }),
                },
            },
        },
    },
    security: [{ login: ["token"], clearance: ["mod"] }],
} satisfies RouteConfig;

export default function (app: Application, utils: Utils): void {
    app.get(
        endpoint.path,
        ...requireAuth(utils.manager.auth, { require_mod: true }),
        validate(endpoint.request),
        async function (req, res): Promise<void> {
            const target = res.locals.valid.query.target;
            const page = res.locals.valid.query.page;

            const reports = await utils.manager.reports.getReportsByReportee(
                target,
                page,
                Number(process.env.PageSize),
            );

            const final: ReportResponse[] = [];

            for (const report of reports) {
                const pushing = {
                    reporter: report.reporter,
                    target: "",
                    targetID: report.reportee,
                    report: report.reason,
                    date: report.date,
                    type: report.type,
                    id: report.id,
                    author: "",
                };

                // TODO: we should only need these requests once (same target every time). move it out of the loop.
                if (pushing.type === "user") {
                    pushing.target =
                        (
                            await utils.manager.users.getUserDataByID(
                                pushing.targetID as UserId,
                            )
                        )?.username || "";
                } else {
                    const metadata =
                        await utils.manager.projects.getProjectMetadata(
                            pushing.targetID as ProjectId,
                        );

                    if (!metadata) {
                        await utils.manager.reports.resolveReport(pushing.id);
                        continue;
                    }

                    pushing.target = metadata.title;
                    pushing.author = metadata.author.username;
                }

                final.push(pushing);
            }

            res.status(200).json({
                reports: z.array(ReportResponseSchema).parse(final),
            });
        },
    );
}
