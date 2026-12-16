import type { Application } from "express";
import type { Utils } from "@/index";
import { AuthHeaderSchema, requireAuth } from "@/utils/auth";
import { pmUserAuthor, sendAdminLog } from "@/utils/logs";
import { RouteConfig } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { validate } from "@/utils/validate";

export const endpoint = {
    method: "post",
    path: "/api/v1/misc/setLastPolicyUpdate",
    summary: "Set last policy updates to now",
    description:
        "Set the last update time to now for privacy policy, tos, or guidelines.",
    tags: ["Misc"],
    request: {
        headers: AuthHeaderSchema,
        body: {
            content: {
                "application/json": {
                    schema: z.object({
                        types: z.array(
                            z.enum(["privacyPolicy", "tos", "guidelines"]),
                        ),
                    }),
                },
            },
        },
    },
    responses: {
        200: {
            content: {
                "application/json": {
                    schema: z.object({
                        success: z.literal(true),
                    }),
                },
            },
        },
    },
    security: [{ login: ["token"], clearance: ["admin"] }],
} satisfies RouteConfig;

export default function (app: Application, utils: Utils): void {
    app.post(
        endpoint.path,
        validate(endpoint.request),
        ...requireAuth(utils.manager.auth, { require_admin: true }),
        async function (_, res) {
            const username = res.locals.login.username;
            const types = res.locals.valid.body.types;

            for (const type of types) {
                switch (type) {
                    case "privacyPolicy":
                        await utils.manager.misc.setLastPrivacyPolicyUpdate();
                        break;
                    case "tos":
                        await utils.manager.misc.setLastTOSUpdate();
                        break;
                    case "guidelines":
                        await utils.manager.misc.setLastGuidelinesUpdate();
                        break;
                }
            }

            sendAdminLog(
                {
                    action: "Last policy update has been set",
                    content: `${username} set the last policy update for ${types}`,
                    fields: {
                        Admin: username,
                        Types: `\`${types}\``,
                        Date: new Date().toISOString(),
                    },
                },
                pmUserAuthor(username, res.locals.login.id),
                0xff33de,
            );

            res.status(200).json({ success: true });
        },
    );
}
