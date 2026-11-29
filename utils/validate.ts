import type { RouteConfig } from "@asteasolutions/zod-to-openapi";
import type { RequestHandler } from "express";
import type { ParsedQs } from "qs";
import type { z, ZodType } from "zod";

export type RouteSchemas = NonNullable<RouteConfig["request"]>;

type OutputOf<T> = T extends ZodType ? z.output<T> : never;

type BodySchemaOf<B> = B extends {
    content: { "application/json": { schema: infer T } };
}
    ? T
    : B extends { content: { "multipart/form-data": { schema: infer T } } }
      ? T
      : never;

export type Valid<S extends RouteSchemas> = {
    [K in keyof S & ("params" | "query" | "body")]: K extends "body"
        ? OutputOf<BodySchemaOf<S[K]>>
        : OutputOf<S[K]>;
};

export type ValidLocals<S extends RouteSchemas> = { valid: Valid<S> };

export type ValidHandler<
    S extends RouteSchemas,
    ReqBody = Record<string, unknown>,
    ReqQuery = ParsedQs,
    ResBody = unknown,
    RouteParams = Record<string, string>,
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    ExtraLocals extends Record<string, unknown> = {},
> = RequestHandler<
    RouteParams,
    ResBody,
    ReqBody,
    ReqQuery,
    ValidLocals<S> & ExtraLocals
>;

type Rec = Record<string, unknown>;

const isRecord = (v: unknown): v is Rec => typeof v === "object" && v !== null;

const isZodSchema = (v: unknown): v is ZodType =>
    isRecord(v) && typeof v.safeParse === "function";

const defOf = (schema: unknown): Rec => {
    const def = isRecord(schema) ? (schema._def ?? schema.def) : undefined;
    return isRecord(def) ? def : {};
};

const formatOf = (schema: unknown): unknown => {
    const fromDef = (
        defOf(schema).openapi as { metadata?: unknown } | undefined
    )?.metadata;
    const meta =
        fromDef ??
        (isRecord(schema) && typeof schema.meta === "function"
            ? schema.meta()
            : undefined);
    return isRecord(meta) ? meta.format : undefined;
};

const isFileSchema = (schema: unknown): boolean => {
    for (let s = schema, depth = 0; depth < 10; depth++) {
        if (formatOf(s) === "binary") {
            return true;
        }
        const d = defOf(s);
        const next = d.innerType ?? d.element ?? d.type ?? d.schema;
        if (!isZodSchema(next)) {
            return false;
        }
        s = next;
    }
    return false;
};

const stripFileFields = (schema: ZodType): ZodType => {
    if (
        !("shape" in schema && isRecord(schema.shape)) ||
        !("omit" in schema && typeof schema.omit === "function")
    ) {
        return schema;
    }
    const mask = Object.fromEntries(
        Object.entries(schema.shape)
            .filter(([, field]) => isFileSchema(field))
            .map(([key]) => [key, true]),
    );
    return Object.keys(mask).length ? schema.omit(mask) : schema;
};

const getBodySchema = (
    body: RouteSchemas["body"],
    isMultipart: boolean,
): ZodType | undefined => {
    const media =
        body?.content?.[
            isMultipart ? "multipart/form-data" : "application/json"
        ];
    const schema = media && "schema" in media ? media.schema : undefined;
    if (!isZodSchema(schema)) {
        return undefined;
    }
    return isMultipart ? stripFileFields(schema) : schema;
};

export const validate =
    <
        S extends RouteSchemas,
        ExtraLocals extends Record<string, unknown> = Record<string, unknown>,
    >(
        schemas: S,
    ): ValidHandler<
        S,
        Record<string, unknown>,
        ParsedQs,
        unknown,
        Record<string, string>,
        ExtraLocals
    > =>
    (req, res, next): void => {
        const isMultipart = Boolean(req.is("multipart/form-data"));
        const out: Rec = {};

        for (const [key, schema] of [
            ["params", schemas.params],
            ["query", schemas.query],
            ["body", getBodySchema(schemas.body, isMultipart)],
        ] as const) {
            if (!isZodSchema(schema)) {
                continue;
            }

            const result = schema.safeParse(req[key]);
            if (!result.success) {
                const issues = result.error.issues.map((i) => ({
                    path: i.path.join("."),
                    message: i.message,
                }));
                const { path, message } = issues[0];
                res.status(400).json({
                    error: path ? `${path}: ${message}` : message,
                    issues,
                });
                return;
            }
            out[key] = result.data;
        }

        res.locals.valid = out as Valid<S>;
        next();
    };
