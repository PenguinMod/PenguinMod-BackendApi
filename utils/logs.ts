import "dotenv/config";
import { BaseMessage } from "../api/v1/db/types";
import { MessageId, ProjectId, UserId } from "../api/v1/db/new-types";

type WebhookField = { name: string; value: string; inline?: boolean };
type WebhookAuthor = { name: string; icon_url?: string; url?: string };
type WebhookEmbed = {
    title?: string;
    description?: string;
    color?: number;
    fields?: WebhookField[];
    author?: WebhookAuthor;
    timestamp?: string;
    url?: string;
    image?: { url: string };
};
type WebhookPayload = {
    content?: string;
    embeds?: WebhookEmbed[];
    allowed_mentions?: Record<string, unknown>;
};
type AdminLogData = {
    action: string;
    content: string;
    fields: Record<string, string>;
};

type UserData = {
    username: string;
    id: UserId;
};

const webhooks = {
    heat: process.env.HeatWebhook,
    report: process.env.ReportWebhook,
    admin: process.env.AdminWebhook,
    creation: process.env.CreationWebhook,
    featured: process.env.FeaturedWebhook,
    websiteInfo: process.env.WebsiteInfoWebhook,
    messages: process.env.MessagesWebhook,
    watchlist: process.env.WatchlistWebhook,
} satisfies Record<string, string | undefined>;

const homeUrl = process.env.HomeURL ?? "";
const studioUrl = process.env.StudioURL ?? "";
const apiUrl = process.env.ApiURL ?? "";

function profileUrlName(username: string): string {
    return `${homeUrl}/profile?user=${encodeURIComponent(username)}`;
}

function profileUrlID(id: UserId): string {
    return `${homeUrl}/profile?id=${encodeURIComponent(id)}`;
}

function projectUrl(id: ProjectId): string {
    return `${studioUrl}/#${encodeURIComponent(String(id))}`;
}

function projectThumbnailUrl(id: ProjectId, cacheBust = false): string {
    const base = `${apiUrl}/api/v1/projects/getproject?requestType=thumbnail&projectID=${encodeURIComponent(String(id))}`;
    return cacheBust ? `${base}&rnd=${Math.random()}` : base;
}

function codeBlock(value: string, type?: string): string {
    return `\`\`\`${type ? type : ""}\n${value.replace(/```/g, "'''")}\n\`\`\``;
}

function pmUserAuthor(username: string, id: UserId | null): WebhookAuthor {
    const icon_url =
        `${apiUrl}/api/v1/users/getpfp?` +
        (id
            ? `id=${encodeURIComponent(id)}`
            : `username=${encodeURIComponent(username)}`);
    return {
        name: username,
        icon_url,
        url: id ? profileUrlID(id) : profileUrlName(username),
    };
}

async function postWebhook(
    url: string | undefined,
    payload: WebhookPayload,
): Promise<void> {
    if (!url) {
        console.warn("Webhook URL is not configured");
        return;
    }

    if (!payload.allowed_mentions) {
        payload.allowed_mentions = { parse: [] };
    }

    try {
        const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });

        if (!response.ok) {
            console.error(
                `Webhook request failed: ${response.status} ${response.statusText}\n${JSON.stringify(payload, undefined, 2)}`,
            );
        }
    } catch (error: unknown) {
        console.error("Failed to send webhook:", error);
    }
}

function sendHeatLog(
    text: string,
    triggers: string[],
    location: string,
    user_info: unknown,
    color = 0xff0000,
): void {
    postWebhook(webhooks.heat, {
        embeds: [
            {
                title: "Filter Triggered",
                color,
                description: codeBlock(text, "ansi"),
                fields: [
                    { name: "Location", value: `\`${location}\`` },
                    { name: "Info", value: `\`${JSON.stringify(user_info)}\`` },
                    {
                        name: "Triggers",
                        value: `\`${JSON.stringify(triggers)}\``,
                    },
                ],
                timestamp: new Date().toISOString(),
            },
        ],
    });
}

function sendRenameLog(
    oldUsername: string,
    newUsername: string,
    id: UserId,
): void {
    postWebhook(webhooks.websiteInfo, {
        embeds: [
            {
                title: "User has new name",
                color: 0xa185af,
                description: `${oldUsername}'s (${id}) username is now ${newUsername}`,
                fields: [
                    { name: "Old Username", value: `\`${oldUsername}\`` },
                    { name: "New Username", value: `\`${newUsername}\`` },
                    { name: "ID", value: `\`${id}\`` },
                    { name: "URL", value: profileUrlID(id) },
                ],
                author: pmUserAuthor(newUsername, id),
                timestamp: new Date().toISOString(),
            },
        ],
    });
}

export type ReportTargetData = {
    name: string;
} & (
    | {
          type: "user";
          id: UserId;
      }
    | {
          type: "project";
          id: ProjectId;
      }
);

function sendReportLog(
    username: string,
    targetData: ReportTargetData,
    reason: string,
): void {
    postWebhook(webhooks.report, {
        content: `${username} reported ${targetData.name}`,
        embeds: [
            {
                title: `${targetData.name} was reported`,
                color: 0xff0000,
                fields: [
                    { name: "Type", value: `\`${targetData.type}\`` },
                    { name: "Reported by", value: username },
                    {
                        name: "Target",
                        value: `${targetData.name}, (\`${targetData.id}\`)`,
                    },
                    { name: "Reason", value: codeBlock(reason) },
                ],
                author:
                    targetData.type === "user"
                        ? pmUserAuthor(targetData.name, targetData.id)
                        : undefined,
                timestamp: new Date().toISOString(),
            },
        ],
    });
}

function sendMultiReportLog(
    user: UserData,
    targetData: ReportTargetData,
    reason: string,
): void {
    postWebhook(webhooks.report, {
        content: `${user.username} reported ${targetData.name}`,
        embeds: [
            {
                title: "Multiple Reports",
                color: 0xff0000,
                fields: [
                    {
                        name: "Reporter",
                        value: `${user.username} (\`${user.id}\`)`,
                    },
                    {
                        name: "Target",
                        value: `${targetData.name} (\`${targetData.id}\`)`,
                    },
                    { name: "Reason", value: codeBlock(reason) },
                    { name: "URL", value: profileUrlID(user.id) },
                ],
                author:
                    targetData.type === "user"
                        ? pmUserAuthor(targetData.name, targetData.id)
                        : undefined,
                timestamp: new Date().toISOString(),
            },
        ],
    });
}

function sendAdminUserLog(
    user: UserData,
    target: UserData,
    action: string,
    color = 0xff0000,
    extraFields: Record<string, string> = {},
): void {
    sendAdminLog(
        {
            action,
            content: `${user.username}: ${action}, Target: ${target.username}`,
            fields: {
                Mod: user.username,
                Target: target.username,
                ...extraFields,
                URL: profileUrlID(target.id),
            },
        },
        pmUserAuthor(user.username, user.id),
        color,
    );
}

function sendAdminLog(
    data: AdminLogData,
    author: WebhookAuthor | undefined,
    color = 0xff0000,
    allowed_mentions?: Record<string, unknown>,
): void {
    postWebhook(webhooks.admin, {
        content: data.content,
        embeds: [
            {
                title: data.action,
                color,
                fields: Object.entries(data.fields).map(([name, value]) => ({
                    name,
                    value,
                })),
                author,
            },
        ],
        allowed_mentions,
    });
}

function disputeLog(
    user: UserData,
    originalID: MessageId,
    originalReason: BaseMessage,
    reply: string,
    projectID: ProjectId | null,
    color = 0x8fdc3d,
): void {
    postWebhook(webhooks.messages, {
        content: `${user.username} replied to moderator message`,
        embeds: [
            {
                title: `Reply by ${user.username}`,
                color,
                fields: [
                    { name: "\u200B", value: codeBlock(reply) },
                    {
                        name: "Message Replied to",
                        value: codeBlock(originalReason?.message ?? ""),
                    },
                    { name: "Message ID", value: `\`(${originalID})\`` },
                    {
                        name: "Project ID (if applicable)",
                        value: projectID
                            ? String(projectID)
                            : "(not applicable)",
                    },
                ],
                author: pmUserAuthor(user.username, user.id),
                timestamp: new Date().toISOString(),
            },
        ],
    });
}

function modResponse(
    approver: UserData,
    disputer: string,
    messageID: string,
    originalDispute: string,
    reply: string,
    color = 0x70066e,
): void {
    postWebhook(webhooks.messages, {
        content: `${approver.username} responded to reply from ${disputer}`,
        embeds: [
            {
                title: `${approver.username} responded to a reply`,
                color,
                fields: [
                    { name: "\u200B", value: codeBlock(reply) },
                    {
                        name: "Original Reply",
                        value: codeBlock(originalDispute),
                    },
                    { name: "Message ID", value: `\`(${messageID})\`` },
                ],
                author: pmUserAuthor(approver.username, approver.id),
                timestamp: new Date().toISOString(),
            },
        ],
    });
}

function modMessage(
    approver: UserData,
    target: string,
    messageID: string,
    message: string,
    color = 0x70066e,
): void {
    postWebhook(webhooks.messages, {
        content: `${approver.username} messaged ${target}`,
        embeds: [
            {
                title: `${approver.username} messaged ${target}`,
                color,
                fields: [
                    { name: "\u200B", value: codeBlock(message) },
                    { name: "Message ID", value: `\`(${messageID})\`` },
                ],
                author: pmUserAuthor(approver.username, approver.id),
                timestamp: new Date().toISOString(),
            },
        ],
    });
}

// TODO: clean this up to be more type safe
function sendCreationLog(
    username: string,
    id: ProjectId | UserId,
    name: string,
    type: "account" | "upload" | "update",
    color = 0x25da5b,
): void {
    const isAccount = type === "account";
    const isProjectUpdate = type === "update";

    const embed: WebhookEmbed = {
        title: `${username} created a new ${type}`,
        color,
        fields: [
            {
                name: isAccount ? "Account info" : "Project info",
                value: isAccount
                    ? `${username} (\`${id}\`)`
                    : `${name} (\`${id}\`)`,
            },
            {
                name: "URL",
                value: isAccount
                    ? profileUrlID(id as UserId)
                    : projectUrl(id as ProjectId),
            },
        ],
        author: isAccount ? pmUserAuthor(username, id as UserId) : undefined,
        description: isAccount ? "" : `Project ID: \`${id}\``,
        timestamp: new Date().toISOString(),
    };

    if (!isAccount) {
        embed.image = { url: projectThumbnailUrl(id as ProjectId, true) };
    }

    postWebhook(webhooks.creation, {
        content: isAccount
            ? `${username} created a new account`
            : isProjectUpdate
              ? `${username} updated a project (${name})`
              : `${username} created a new project (${name})`,
        embeds: [embed],
    });
}

function sendFeatureLog(id: ProjectId, title: string, creator: UserData): void {
    const projectTitle = title.substring(0, 250);

    postWebhook(webhooks.featured, {
        content: `⭐ **${projectTitle}** has been featured! ⭐`,
        embeds: [
            {
                title: projectTitle,
                description: `Project ID: \`${id}\``,
                image: { url: projectThumbnailUrl(id) },
                color: 16771677,
                url: projectUrl(id),
                author: pmUserAuthor(creator.username, creator.id),
            },
        ],
    });
}

const watchlist = {
    sendProjectUploadLog(
        id: ProjectId,
        title: string,
        creator: UserData,
    ): void {
        const projectTitle = title.substring(0, 250);
        postWebhook(webhooks.watchlist, {
            content: `**${projectTitle}** has been uploaded by ${creator.username}`,
            embeds: [
                {
                    title: projectTitle,
                    description: `Project ID: \`${id}\``,
                    image: { url: projectThumbnailUrl(id) },
                    color: 0xbf8939,
                    url: projectUrl(id),
                    author: pmUserAuthor(creator.username, creator.id),
                },
            ],
        });
    },

    sendProjectUpdateLog(
        id: ProjectId,
        title: string,
        creator: UserData,
    ): void {
        const projectTitle = title.substring(0, 250);
        postWebhook(webhooks.watchlist, {
            content: `**${projectTitle}** has been updated by ${creator.username}`,
            embeds: [
                {
                    title: projectTitle,
                    description: `Project ID: \`${id}\``,
                    image: { url: projectThumbnailUrl(id) },
                    color: 0xbf8939,
                    url: projectUrl(id),
                    author: pmUserAuthor(creator.username, creator.id),
                },
            ],
        });
    },

    sendUsernameUpdateLog(
        oldUsername: string,
        newUsername: string,
        id: UserId,
    ): void {
        postWebhook(webhooks.watchlist, {
            content: `**${oldUsername}** has changed their username to **${newUsername}**`,
            embeds: [
                {
                    title: newUsername,
                    description: `User ID: \`${id}\``,
                    color: 0xcecd77,
                    url: `${homeUrl}/profile?id=${encodeURIComponent(id)}`,
                    author: pmUserAuthor(newUsername, id),
                },
            ],
        });
    },

    putOnWatchlist(user: UserData, admin: UserData): void {
        postWebhook(webhooks.watchlist, {
            content: `**${user.username}** has been put on the watchlist by ${admin.username}`,
            embeds: [
                {
                    title: `${user.username} is now on the watchlist`,
                    color: 0xdba678,
                    url: profileUrlID(user.id),
                    author: pmUserAuthor(admin.username, admin.id),
                },
            ],
        });
    },
};

export {
    sendHeatLog,
    sendReportLog,
    sendMultiReportLog,
    sendAdminUserLog,
    sendAdminLog,
    disputeLog,
    modResponse,
    modMessage,
    sendCreationLog,
    sendFeatureLog,
    sendRenameLog,
    watchlist,
    pmUserAuthor,
};
