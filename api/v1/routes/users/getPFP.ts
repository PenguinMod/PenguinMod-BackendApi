import type { Application } from "express";
import type { Utils } from "../../../../index";
import { makeUsername, userId } from "../../db/new-types";

export default function (app: Application, utils: Utils): void {
    app.get("/api/v1/users/getpfp", async function (req, res) {
        const packet = req.query;

        const username = makeUsername(String(packet.username));
        const given_id = userId(String(packet.id));

        const id = given_id
            ? given_id
            : (await utils.manager.users.getUserData(username))?.id;
        if (!id) {
            return res.status(404).json({ error: "UserNotFound" });
        }

        const pfp = await utils.manager.users.getProfilePicture(id);
        if (!pfp) {
            if (!given_id) {
                throw new Error(
                    `PFP Not Found for user ${username} (id: ${id})`,
                );
            }
            return res.status(404).json({ error: "UserNotFound " });
        }

        res.status(200);
        res.header("Content-Type", "image/png");
        res.header("Cache-Control", "public, max-age=90");
        res.send(pfp);
    });
}
