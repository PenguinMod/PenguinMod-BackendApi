import type { Application } from "express";
import type { Utils } from "@/index";
import { requireAuth } from "@/utils/auth";
import { sendAdminUserLog } from "@/utils/logs";
import { makeUsername } from "@/api/v1/db/new-types";

export default function (app: Application, utils: Utils): void {
    app.post(
        "/api/v1/users/assignPosition",
        ...requireAuth(utils.manager.auth, { require_admin: true }),
        async function (req, res) {
            const packet = req.body;

            const target = makeUsername(String(packet.target));
            const admin = String(packet.admin) === "true";
            const moderator = String(packet.approver) === "true";

            const username = res.locals.login.username;

            const targetData = await utils.manager.users.setPermissions(
                target,
                {
                    admin,
                    moderator,
                },
            );

            if (!targetData) {
                return res.status(400).json({ error: "AccountDoesNotExist" });
            }

            const fields: Record<string, string> = {};

            if (targetData.admin !== admin) {
                fields.Admin = `${targetData.admin} -> ${admin}`;
            }
            if (targetData.moderator !== moderator) {
                fields.Approver = `${targetData.moderator} -> ${moderator}`;
            }

            sendAdminUserLog(
                { username, id: res.locals.login.id },
                { username: target, id: targetData.id },
                "Admin or mod has updated user's permissions.",
                0x7f3ddc,
                fields,
            );

            res.status(200).json({ success: true });
        },
    );
}
