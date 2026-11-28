import type { Application } from "express";
import type { Utils } from "../../../../index";
import { RouteConfig } from "@asteasolutions/zod-to-openapi";
import { PolicyUpdates, PolicyUpdatesSchema } from "../../db/types";

export const endpoint = {
    method: "get",
    path: "/api/v1/misc/getLastPolicyUpdate",
    summary: "Get when policies were last updated",
    description:
        "Gets when privacy policy, TOS, and uploading guidelines were last updated",
    tags: ["Misc"],
    request: {},
    responses: {
        200: {
            content: {
                "application/json": {
                    schema: PolicyUpdatesSchema,
                },
            },
        },
    },
} satisfies RouteConfig;

export default function (app: Application, utils: Utils): void {
    app.get(endpoint.path, async function (req, res) {
        const lastPolicyUpdate: PolicyUpdates =
            await utils.manager.misc.getLastPolicyUpdate();

        res.status(200).json(lastPolicyUpdate);
    });
}
