import type { Application } from "express";
import type { Utils } from "../../../../index";
import { maybeAuth } from "../../../../utils/auth";
import { RouteConfig } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import { ExtProjectDataSchema, ProjectIdSchema } from "../../db/types";
import { validate } from "../../../../utils/validate";
import sharp from "sharp";

const querySchema = z.object({
    requestType: z.enum(["metadata", "protobuf", "assets", "thumbnail"]),
    projectID: ProjectIdSchema,
});

const ServiceUnavailableResponseSchema = z.object({
    error: z.literal("Viewing is disabled"),
});

const NotFoundSchema = z.object({
    error: z.enum(["ProjectNotFound", "ThumbnailNotFound"]),
});

type ServiceErrorBody = z.infer<typeof ServiceUnavailableResponseSchema>;
type NotFoundBody = z.infer<typeof NotFoundSchema>;

const AssetsResponseSchema = z.union([
    z.array(
        z.object({
            id: z.string(),
            url: z.string(),
        }),
    ),
    z.array(
        z.object({
            id: z.string(),
            buffer: z.string().meta({
                format: "byte",
                description: "Base64-encoded binary data",
            }),
        }),
    ),
]);

type AssetsResponse = z.infer<typeof AssetsResponseSchema>;

const BinaryResponseSchema = z.string().openapi({
    type: "string",
    format: "binary",
});

export const endpoint = {
    method: "get",
    path: "/api/v1/projects/getproject",
    summary: "Get project",
    description:
        "Used to get individual parts of a project's data. Can get metadata, protobuf, assets, or thumbnail.",
    tags: ["Projects"],
    request: {
        query: querySchema,
    },
    responses: {
        503: {
            description: "Viewing is disabled",
            content: {
                "application/json": {
                    schema: ServiceUnavailableResponseSchema,
                },
            },
        },
        200: {
            content: {
                "application/json": {
                    schema: z.union([
                        ExtProjectDataSchema,
                        AssetsResponseSchema,
                    ]),
                },
                "application/octet-stream": {
                    schema: BinaryResponseSchema,
                },
                "image/webp": {
                    schema: BinaryResponseSchema,
                },
            },
        },
        404: {
            description: "Not found",
            content: {
                "application/json": {
                    schema: NotFoundSchema,
                },
            },
        },
    },
} satisfies RouteConfig;

export default function (app: Application, utils: Utils): void {
    app.get(
        endpoint.path,
        maybeAuth(utils.manager.auth),
        validate(endpoint.request),
        async function (req, res) {
            if (
                !(await utils.manager.misc.getRuntimeConfigItem(
                    "viewingEnabled",
                ))
            ) {
                return res.status(503).json({
                    error: "Viewing is disabled",
                } satisfies ServiceErrorBody);
            }

            const requestType = res.locals.valid.query.requestType;
            const projectID = res.locals.valid.query.projectID;

            const metadata =
                await utils.manager.projects.getProjectMetadata(projectID);
            if (!metadata) {
                return res
                    .status(404)
                    .json({ error: "ProjectNotFound" } satisfies NotFoundBody);
            }

            const is_author =
                res.locals.login &&
                metadata.author.username === res.locals.login.username;
            const is_mod = res.locals.login && res.locals.login.isMod;

            if (
                ((!is_author && !metadata.public) || metadata.hardReject) &&
                !is_mod
            ) {
                return res
                    .status(404)
                    .json({ error: "ProjectNotFound" } satisfies NotFoundBody);
            }

            const cache =
                (metadata.public ? "public, " : "private, ") + "max-age=90";

            switch (requestType) {
                case "protobuf": {
                    // views get checked here because projects have to be gotten from here
                    // or projectwrapper but we don't use that rn
                    if (req.clientIp) {
                        await utils.manager.projects.projectView(
                            projectID,
                            req.clientIp,
                        );
                    }

                    const project: Buffer =
                        await utils.manager.projects.getProjectFile(projectID);

                    return res
                        .status(200)
                        .type("application/octet-stream")
                        .send(project);
                }
                case "assets": {
                    const assets =
                        await utils.manager.projects.getProjectAssets(
                            projectID,
                        );

                    type BufferItem = { id: string; buffer: Buffer };
                    type UrlItem = { id: string; url: string };
                    type Items = BufferItem[] | UrlItem[];

                    const isBufferArr = (
                        assets: Items,
                    ): assets is BufferItem[] => {
                        return assets.length > 0 && "buffer" in assets[0];
                    };

                    const final_assets = isBufferArr(assets)
                        ? assets.map((asset) => ({
                              id: asset.id,
                              buffer: asset.buffer.toString("base64"),
                          }))
                        : assets;

                    res.header("Cache-Control", cache);

                    return res
                        .status(200)
                        .json(
                            AssetsResponseSchema.parse(
                                final_assets satisfies AssetsResponse,
                            ),
                        );
                }
                case "thumbnail": {
                    const thumbnail =
                        await utils.manager.projects.getProjectImage(projectID);

                    if (!thumbnail) {
                        return res.status(404).json({
                            error: "ThumbnailNotFound",
                        } satisfies NotFoundBody);
                    }

                    const metadata = await sharp(thumbnail).metadata();

                    return res
                        .status(200)
                        .type(metadata.mediaType ?? "application/octet-stream")
                        .header("Cache-Control", cache)
                        .send(thumbnail);
                }

                case "metadata": {
                    return res
                        .status(200)
                        .json(ExtProjectDataSchema.parse(metadata));
                }
            }
        },
    );
}
