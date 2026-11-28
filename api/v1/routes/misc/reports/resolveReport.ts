import type { Application } from "express";
import type { Utils } from "../../../../../index";
import { AuthHeaderSchema, requireAuth } from "../../../../../utils/auth";
import { RouteConfig } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { validate } from "../../../../../utils/validate";
import { ReportIdSchema } from "../../../db/types";

export const endpoint = {
    method: "post",
    path: "/api/v1/reports/resolveReport",
    summary: "Resolve a report",
    tags: ["Reports"],
    request: {
        body: {
            content: {
                "application/json": {
                    schema: z.object({
                        reportID: ReportIdSchema,
                    }),
                },
            },
        },
        headers: AuthHeaderSchema,
    },
    responses: {
        200: {
            content: {
                "application/json": {
                    schema: z.object({ success: z.literal(true) }),
                },
            },
        },
    },
    security: [{ login: ["token"], clearance: ["mod"] }],
} satisfies RouteConfig;

export default function (app: Application, utils: Utils): void {
    app.post(
        endpoint.path,
        ...requireAuth(utils.manager.auth, { require_mod: true }),
        validate(endpoint.request),
        async function (req, res) {
            const reportID = res.locals.valid.body.reportID;

            if (!(await utils.manager.reports.getReport(reportID))) {
                return res.status(404).json({ error: "Report not found" });
            }

            await utils.manager.reports.resolveReport(reportID);

            res.status(200).json({ success: true });
        },
    );
}
