import type { Application } from "express";
import type { Utils } from "@/index";
import { AuthHeaderSchema, requireAuth } from "@/utils/auth";
import { pmUserAuthor, sendAdminLog } from "@/utils/logs";

import { RouteConfig } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { validate } from "@/utils/validate";
import { IllegalListType, IllegalListTypeSchema } from "../../db/types";

export const endpoint = {
    method: "post",
    path: "/api/v1/misc/setProfanityList",
    summary: "Set items of the profanity list",
    description:
        "Set the fields of parts of the profanity list (kinda misnomer).",
    tags: ["Misc"],
    request: {
        headers: AuthHeaderSchema,
        body: {
            content: {
                "application/json": {
                    schema: z.object({
                        json: z.record(
                            IllegalListTypeSchema,
                            z.array(z.string()),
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

            const words = res.locals.valid.body.json;

            let diff = "```diff\n";
            const old = await utils.manager.misc.getIllegalWords();
            for (const [key_fake, value] of Object.entries(words)) {
                const key = key_fake as IllegalListType;

                await utils.manager.misc.setIllegalWords(key, value);

                const newDiff = value.filter((x) => !old[key].includes(x));
                const oldDiff = old[key].filter((x) => !value.includes(x));

                if (newDiff.length < 1 && oldDiff.length < 1) {
                    continue;
                }

                diff += `### ${key} ###\n`;

                for (const word of newDiff) {
                    diff += `+ ${word}\n`;
                }
                for (const word of oldDiff) {
                    diff += `- ${word}\n`;
                }
            }
            diff += "```";

            sendAdminLog(
                {
                    action: "Profanity list has been set",
                    content: `${username} set the profanity list`,
                    fields: {
                        Admin: username,
                        Difference: diff,
                    },
                },
                pmUserAuthor(username, res.locals.login.id),
                0x3ddc5b,
            );

            res.status(200).json({ success: true });
        },
    );
}
