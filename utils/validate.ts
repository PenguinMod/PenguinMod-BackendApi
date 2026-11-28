import type { RouteConfig } from "@asteasolutions/zod-to-openapi";
import type { RequestHandler } from "express";
import type { ParsedQs } from "qs";
import type { z, ZodType } from "zod";

export type RouteSchemas = NonNullable<RouteConfig["request"]>;

type OutputOf<T> = T extends ZodType ? z.output<T> : never;

type JsonBodySchema<B> = B extends {
    content: { "application/json": { schema: infer T } };
}
    ? T
    : never;

export type Valid<S extends RouteSchemas> = {
    [K in keyof S & ("params" | "query" | "body")]: K extends "body"
        ? OutputOf<JsonBodySchema<S[K]>>
        : OutputOf<S[K]>;
};

export type ValidLocals<S extends RouteSchemas> = {
    valid: Valid<S>;
};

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

// Duck-typed so it works with both zod v3 and v4. `request.body.content[...].schema`
// can also be a raw OpenAPI SchemaObject / ReferenceObject, which we can't validate with.
const isZodSchema = (value: unknown): value is ZodType =>
    typeof value === "object" &&
    value !== null &&
    typeof (value as { safeParse?: unknown }).safeParse === "function";

const getBodySchema = (body: RouteSchemas["body"]): ZodType | undefined => {
    const media = body?.content?.["application/json"];
    if (!media || !("schema" in media)) {
        return undefined;
    }
    return isZodSchema(media.schema) ? media.schema : undefined;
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
        const out: Record<string, unknown> = {};

        const targets = [
            ["params", schemas.params],
            ["query", schemas.query],
            ["body", getBodySchema(schemas.body)],
        ] as const;

        for (const [key, schema] of targets) {
            if (!isZodSchema(schema)) {
                continue;
            }

            const result = schema.safeParse(req[key]);
            if (!result.success) {
                const issue = result.error.issues[0];
                const where = issue.path.join(".");
                res.status(400).json({
                    error: where ? `${where}: ${issue.message}` : issue.message,
                    issues: result.error.issues.map((i) => ({
                        path: i.path.join("."),
                        message: i.message,
                    })),
                });
                return;
            }

            out[key] = result.data;
        }

        res.locals.valid = out as Valid<S>;
        next();
    };
