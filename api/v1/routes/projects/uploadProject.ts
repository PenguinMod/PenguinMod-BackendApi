import { Application } from "express";
import { requireAuth } from "../../../../utils/auth";
import { Utils } from "../../../../index";
import { file_size_limit, unlinkMulter } from "../../../../utils/misc";
import { protobufToJson } from "pmp-protobuf";
import { projectId } from "../../db/new-types";
import { sendCreationLog, watchlist } from "../../../../utils/logs";
import { readFileSync } from "fs";
import sharp from "sharp";
import { RouteConfig } from "@asteasolutions/zod-to-openapi";
import z from "zod";
import { validate } from "../../../../utils/validate";
import { ProjectIdSchema } from "../../db/types";

const ErrorSchema = z.union([
    z.object({
        error: z.enum([
            "Uploaded in the last 8 minutes",
            "You must verify your email to upload a project",
            "IllegalWordsUsed",
            "Missing json file, thumbnail, or assets",
            "Invalid protobuf file",
            "Remix project does not exist",
            "Invalid image",
        ]),
    }),
    z.object({
        error: z.literal("Invalid protobuf file"),
        message: z.string(),
    }),
    z.object({
        error: z.literal("ExtensionsNotAllowed"),
        extensions: z.array(z.string().meta({ description: "Extension ID" })),
    }),
]);

type ErrorT = z.infer<typeof ErrorSchema>;

const BodySchema = z.object({
    private: z.stringbool().default(false),
    title: z.string().max(100).min(3),
    instructions: z.string().max(4096),
    notes: z.string().max(4096),
    remix: ProjectIdSchema.transform((id) =>
        id === "undefined" ? projectId("") : id,
    ).default(projectId("")),
    rating: z.enum([""]).default(""),
});

const BodyEndpointSchema = BodySchema.extend({
    jsonFile: z.any().meta({
        type: "string",
        format: "binary",
    }),
    thumbnail: z.any().meta({
        type: "string",
        format: "binary",
    }),
    assets: z.any().meta({
        type: "array",
        items: {
            type: "string",
            format: "binary",
        },
        maxItems: Number(process.env.MaxFilesUpload),
    }),
});

export const endpoint = {
    method: "post",
    path: "/api/v1/projects/uploadProject",
    summary: "Upload project",
    tags: ["Projects"],
    request: {
        body: {
            content: {
                "multipart/form-data": {
                    schema: BodyEndpointSchema,
                },
            },
        },
    },
    responses: {
        503: {
            content: {
                "application/json": {
                    schema: z.object({
                        error: z.enum(["Uploading is disabled", "NoProjectID"]),
                    }),
                },
            },
        },
        400: {
            content: {
                "application/json": {
                    schema: ErrorSchema,
                },
            },
        },
        200: {
            content: {
                "application/json": {
                    schema: z.object({ id: ProjectIdSchema }),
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
        utils.upload.fields([
            { name: "jsonFile", maxCount: 1 },
            { name: "thumbnail", maxCount: 1 },
            // assets
            { name: "assets", maxCount: Number(process.env.MaxFilesUpload) },
        ]),
        file_size_limit,
        unlinkMulter,
        validate({
            body: {
                content: {
                    "multipart/form-data": {
                        schema: BodySchema,
                    },
                },
            },
        }),
        async function (req, res) {
            if (
                !(await utils.manager.misc.getRuntimeConfigItem(
                    "uploadingEnabled",
                ))
            ) {
                return res.status(503).json({ error: "Uploading is disabled" });
            }

            const username = res.locals.login.username;
            const userid = res.locals.login.id;
            const isDonator = res.locals.login.isDonator;
            const hasModPerms = res.locals.login.isMod;

            const priv = res.locals.valid.body.private && hasModPerms;

            if (!res.locals.login.emailVerified) {
                return res.status(400).json({
                    error: "You must verify your email to upload a project",
                } satisfies ErrorT);
            }

            const title = res.locals.valid.body.title;
            const instructions = res.locals.valid.body.instructions;
            const notes = res.locals.valid.body.notes;

            const illegalProjectInfo = {
                author: { id: userid, username: username },
            };
            if (
                await utils.manager.misc.illegalWordingError(
                    title,
                    "projectTitle",
                    illegalProjectInfo,
                )
            ) {
                return res
                    .status(400)
                    .json({ error: "IllegalWordsUsed" } satisfies ErrorT);
            }

            if (
                await utils.manager.misc.illegalWordingError(
                    instructions,
                    "projectInstructions",
                    illegalProjectInfo,
                )
            ) {
                return res
                    .status(400)
                    .json({ error: "IllegalWordsUsed" } satisfies ErrorT);
            }

            if (
                await utils.manager.misc.illegalWordingError(
                    notes,
                    "projectNotes",
                    illegalProjectInfo,
                )
            ) {
                return res
                    .status(400)
                    .json({ error: "IllegalWordsUsed" } satisfies ErrorT);
            }

            if (
                !req.files ||
                Array.isArray(req.files) ||
                !req.files.jsonFile ||
                !req.files.thumbnail ||
                !req.files.assets
            ) {
                return res.status(400).json({
                    error: "Missing json file, thumbnail, or assets",
                } satisfies ErrorT);
            }

            // the jsonfile is in protobuf format so convert it to json
            const protobufFile = readFileSync(req.files.jsonFile[0].path);
            let jsonFile;
            try {
                jsonFile = protobufToJson(protobufFile);
            } catch (e) {
                const message =
                    e instanceof Error
                        ? e.message
                        : String(
                              e && typeof e === "object" && "message" in e
                                  ? e.message
                                  : e,
                          );
                return res.status(400).json({
                    error: "Invalid protobuf file",
                    message,
                } satisfies ErrorT);
            }

            const remix = res.locals.valid.body.remix;
            let original_remix_project = null;
            if (remix) {
                original_remix_project =
                    await utils.manager.projects.getProjectMetadata(remix);
                if (
                    !original_remix_project ||
                    !original_remix_project.public ||
                    original_remix_project.hardReject
                ) {
                    return res.status(400).json({
                        error: "Remix project does not exist",
                    } satisfies ErrorT);
                }
            }

            if (res.locals.login.rank < 1 && !res.locals.login.isMod) {
                const illegalExtensions =
                    await utils.manager.projects.validateAreProjectExtensionsAllowed(
                        jsonFile.extensions || [],
                        jsonFile.extensionURLs || {},
                    );
                if (illegalExtensions.length > 0) {
                    return res.status(400).json({
                        error: "ExtensionsNotAllowed",
                        extensions: illegalExtensions,
                    } satisfies ErrorT);
                }
            }

            const lastUpload = res.locals.login.fullMeta.lastUpload;
            const now = Date.now();
            const tooSoon = isDonator
                ? lastUpload > now - 10 * 1000
                : lastUpload >
                  now - (Number(process.env.UploadCooldown) || 1000 * 60 * 8);
            if (tooSoon && !hasModPerms && !isDonator) {
                return res.status(400).json({
                    error: "Uploaded in the last 8 minutes",
                } satisfies ErrorT);
            }

            // TODO: make this atomic

            await utils.manager.users.setLastUpload(
                res.locals.login.id,
                Date.now(),
            );

            const unsized_thumbnail = readFileSync(req.files.thumbnail[0].path);

            let thumbnail;
            try {
                thumbnail = await sharp(unsized_thumbnail, {
                    limitInputPixels: 40_000_000,
                    animated: false,
                    unlimited: false,
                })
                    .resize(240, 180)
                    .webp()
                    .toBuffer();
            } catch (e) {
                return res
                    .status(400)
                    .json({ error: "Invalid image" } satisfies ErrorT);
            }

            // TODO: use mmmagic to verify this is a valid image

            const assets = [];

            for (let i = 0; i < req.files.assets.length; i++) {
                const asset = readFileSync(req.files.assets[i].path);
                const id = req.files.assets[i].originalname;
                assets.push({ id: id, buffer: asset });
            }

            const projectID = await utils.manager.projects.publishProject(
                protobufFile,
                assets,
                userid,
                res.locals.login.rank,
                title,
                thumbnail,
                instructions,
                notes,
                remix,
                res.locals.valid.body.rating,
                priv,
            );

            if (!projectID) {
                return res.status(503).json({ error: "NoProjectID" });
            }

            const projectInfo = {
                id: projectID,
                author: illegalProjectInfo.author,
            };
            await utils.manager.misc.maybeIllegalWordingError(
                title,
                "projectTitle",
                projectInfo,
            );
            await utils.manager.misc.maybeIllegalWordingError(
                instructions,
                "projectInstructions",
                projectInfo,
            );
            await utils.manager.misc.maybeIllegalWordingError(
                notes,
                "projectNotes",
                projectInfo,
            );

            sendCreationLog(username, projectID, title, "upload", 0x4a7fb5);

            if (res.locals.login.fullMeta.onWatchlist) {
                watchlist.sendProjectUploadLog(projectID, title, {
                    username,
                    id: userid,
                });
            }

            if (original_remix_project && !priv) {
                const original_creator = original_remix_project.author.id;

                await utils.manager.messages.sendMessage(
                    original_creator,
                    {
                        type: "remix",
                        projectID: remix,
                    },
                    false,
                    projectID,
                );
            }

            res.status(200).json({ id: projectID });
        },
    );
}
