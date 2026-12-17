import "dotenv/config";
import { MongoClient } from "mongodb";
import * as mongodb from "mongodb";
import * as Minio from "minio";
import {
    FeedItem,
    FollowingData,
    IllegalListEntry,
    LoggedIP,
    MessageBase,
    OAuthID,
    OAuthState,
    OTTCode,
    PasswordResetState,
    PolicyUpdateInfo,
    ProjectData,
    ProjectStatItem,
    Report,
    RuntimeConfigItem,
    SentEmail,
    TagWeight,
    UserBlock,
    UserData,
} from "./types";
import Mailjet from "node-mailjet";
import { AssetManager } from "./assets/AssetManager";
import { B2Manager } from "./assets/B2Manager";
import { MinioManager } from "./assets/MinioManager";

export class DBController {
    client: MongoClient;
    db: mongodb.Db;
    users: mongodb.Collection<UserData>;
    accountCustomization: mongodb.Collection;
    loggedIPs: mongodb.Collection<LoggedIP>;
    passwordResetStates: mongodb.Collection<PasswordResetState>;
    sentEmails: mongodb.Collection<SentEmail>;
    followers: mongodb.Collection<FollowingData>;
    oauthIDs: mongodb.Collection<OAuthID>;
    reports: mongodb.Collection<Report>;
    runtimeConfig: mongodb.Collection<RuntimeConfigItem>;
    projects: mongodb.Collection<ProjectData>;
    projectStats: mongodb.Collection<ProjectStatItem>;
    messages: mongodb.Collection<MessageBase>;
    oauthStates: mongodb.Collection<OAuthState>;
    oneTimeTkCodes: mongodb.Collection<OTTCode>;
    userFeed: mongodb.Collection<FeedItem>;
    illegalList: mongodb.Collection<IllegalListEntry>;
    lastPolicyUpdates: mongodb.Collection<PolicyUpdateInfo>;
    blocking: mongodb.Collection<UserBlock>;
    tagWeights: mongodb.Collection<TagWeight>;
    performance_logging: mongodb.Collection;

    minioClient: Minio.Client;

    asset_manager: AssetManager;

    mailjet: Mailjet;

    constructor() {
        // TODO: add more indexes

        this.client = new MongoClient(
            process.env.MongoUri || "mongodb://localhost:27017",
        );

        this.db = this.client.db("pm_apidata");
        this.users = this.db.collection("users");

        this.accountCustomization = this.db.collection("accountCustomization");
        this.loggedIPs = this.db.collection("loggedIPs");

        this.passwordResetStates = this.db.collection("passwordResetStates");

        this.sentEmails = this.db.collection("sentEmails");

        this.followers = this.db.collection("followers");
        this.oauthIDs = this.db.collection("oauthIDs");
        this.reports = this.db.collection("reports");
        this.runtimeConfig = this.db.collection("runtimeConfig");

        this.projects = this.db.collection("projects");

        this.projectStats = this.db.collection("projectStats");

        this.messages = this.db.collection("messages");

        this.oauthStates = this.db.collection("oauthStates");

        this.oneTimeTkCodes = this.db.collection("ottCodes");

        this.userFeed = this.db.collection("userFeed");

        this.illegalList = this.db.collection("illegalList");
        this.lastPolicyUpdates = this.db.collection("lastPolicyUpdates");

        this.blocking = this.db.collection("blocking");

        this.tagWeights = this.db.collection("tagWeights");
        this.performance_logging = this.db.collection("system.profile");

        // Setup minio

        this.minioClient = new Minio.Client({
            endPoint: String(process.env.MinioEndPoint),
            port: Number(process.env.MinioPort),
            useSSL: false,
            accessKey: process.env.MinioClientID,
            secretKey: process.env.MinioClientSecret,
            retryOptions: {
                maximumRetryCount: 0,
            },
        });

        this.mailjet = new Mailjet({
            apiKey: process.env.MJApiKeyPublic,
            apiSecret: process.env.MJApiKeyPrivate,
        });

        if (String(process.env.UseBackblaze) === "true") {
            this.asset_manager = new B2Manager();
        } else {
            this.asset_manager = new MinioManager(this);
        }
    }

    async init(): Promise<void> {
        await this.client.connect();
        await this.users.createIndex({ username: 1 }, { unique: true });
        await this.users.createIndex({ id: 1 }, { unique: true });
        await this.users.createIndex({ token: 1 }, { unique: true });
        await this.users.createIndex({ email: 1 });
        await this.users.createIndex({ unbanTime: 1 });
        await this.users.createIndex({ firstLogin: 1 });
        await this.loggedIPs.createIndex({ id: 1 });
        await this.loggedIPs.createIndex({ ip: 1 });
        await this.passwordResetStates.createIndex(
            { createdAt: 1 },
            { expireAfterSeconds: Number(process.env.LinkExpire) * 60 },
        );
        await this.passwordResetStates.createIndex({ state: 1, email: 1 });
        await this.passwordResetStates.createIndex({ email: 1 });
        await this.sentEmails.dropIndexes();
        await this.sentEmails.createIndex(
            { sentAt: 1 },
            { expireAfterSeconds: Number(process.env.LinkExpire) * 60 },
        );
        await this.sentEmails.createIndex({ userid: 1, sentAt: -1 });
        await this.sentEmails.createIndex({ userip: 1, sentAt: -1 });
        if (!(await this.runtimeConfig.findOne({ id: "viewingEnabled" }))) {
            this.runtimeConfig.insertOne({
                id: "viewingEnabled",
                value: String(process.env.ViewingEnabled) === "true",
            });
        }
        if (!(await this.runtimeConfig.findOne({ id: "uploadingEnabled" }))) {
            this.runtimeConfig.insertOne({
                id: "uploadingEnabled",
                value: String(process.env.UploadingEnabled) === "true",
            });
        }
        if (
            !(await this.runtimeConfig.findOne({
                id: "accountCreationEnabled",
            }))
        ) {
            this.runtimeConfig.insertOne({
                id: "accountCreationEnabled",
                value: String(process.env.AccountCreationEnabled) === "true",
            });
        }
        await this.projects.createIndex({
            title: "text",
            instructions: "text",
            notes: "text",
        });
        await this.projects.createIndex({ id: 1 }, { unique: true });
        await this.projects.createIndex({
            lastUpdate: -1,
            views: -1,
            date: -1,
        });
        await this.projectStats.createIndex({ projectId: -1, type: -1 });
        await this.messages.createIndex({ receiver: -1, id: -1 });
        await this.messages.createIndex({ "message.previous": 1 });
        await this.oauthStates.createIndex(
            { createdAt: 1 },
            { expireAfterSeconds: 60 * 5 },
        ); // give 5 minutes
        await this.oneTimeTkCodes.createIndex(
            { expiresAt: 1 },
            { expireAfterSeconds: 0 },
        );

        await this.followers.createIndex({ active: 1 });
        await this.followers.createIndex({ target: 1, active: 1 });
        await this.followers.createIndex({ target: 1, follower: 1 });
        await this.followers.createIndex({ follower: 1, target: 1, active: 1 });

        await this.oauthIDs.createIndex({ id: 1 });
        await this.oauthIDs.createIndex({ id: 1, method: 1 });
        await this.oauthIDs.createIndex({ method: 1, code: 1 });

        await this.oauthStates.createIndex({ state: 1 });

        await this.userFeed.createIndex({ userID: 1, date: -1 });
        await this.userFeed.createIndex({ data: 1 });

        await this.reports.createIndex({ resolved: 1, date: -1 });
        await this.reports.createIndex({ type: 1, resolved: 1, date: -1 });
        await this.reports.createIndex({ reportee: 1, resolved: 1, date: -1 });
        await this.reports.createIndex({ reporter: 1, resolved: 1, date: -1 });
        await this.reports.createIndex({ reporter: 1, reportee: 1 });

        await this.projectStats.createIndex({
            projectId: 1,
            userId: 1,
            type: 1,
        });
        await this.projectStats.createIndex({ projectId: 1 });

        await this.messages.createIndex({ id: 1 });
        await this.messages.createIndex({ receiver: 1, date: -1 });

        await this.blocking.createIndex({ blocker: 1, target: 1, active: 1 });
        await this.blocking.createIndex({ target: 1, active: 1 });
        await this.blocking.createIndex({ target: 1 });

        if (!(await this.lastPolicyUpdates.findOne({ id: "privacyPolicy" }))) {
            this.lastPolicyUpdates.insertOne({
                id: "privacyPolicy",
                lastUpdate: Date.now(),
            });
            this.lastPolicyUpdates.insertOne({
                id: "TOS",
                lastUpdate: Date.now(),
            });
            this.lastPolicyUpdates.insertOne({
                id: "guidelines",
                lastUpdate: Date.now(),
            });
        }

        {
            if (
                !(await this.illegalList.countDocuments({ id: "illegalWords" }))
            ) {
                this.illegalList.insertOne({ id: "illegalWords", items: [] });
            }
            if (
                !(await this.illegalList.countDocuments({
                    id: "illegalWebsites",
                }))
            ) {
                this.illegalList.insertOne({
                    id: "illegalWebsites",
                    items: [],
                });
            }
            if (
                !(await this.illegalList.countDocuments({
                    id: "spacedOutWordsOnly",
                }))
            ) {
                this.illegalList.insertOne({
                    id: "spacedOutWordsOnly",
                    items: [],
                });
            }
            if (
                !(await this.illegalList.countDocuments({
                    id: "potentiallyUnsafeWords",
                }))
            ) {
                this.illegalList.insertOne({
                    id: "potentiallyUnsafeWords",
                    items: [],
                });
            }
            if (
                !(await this.illegalList.countDocuments({
                    id: "potentiallyUnsafeWordsSpacedOut",
                }))
            ) {
                this.illegalList.insertOne({
                    id: "potentiallyUnsafeWordsSpacedOut",
                    items: [],
                });
            }

            if (
                !(await this.illegalList.countDocuments({
                    id: "legalExtensions",
                }))
            ) {
                this.illegalList.insertOne({
                    id: "legalExtensions",
                    items: [],
                });
            }

            if (
                !(await this.illegalList.countDocuments({
                    id: "unsafeUsernames",
                }))
            ) {
                this.illegalList.insertOne({
                    id: "unsafeUsernames",
                    items: [],
                });
            }
            if (
                !(await this.illegalList.countDocuments({
                    id: "potentiallyUnsafeUsernames",
                }))
            ) {
                this.illegalList.insertOne({
                    id: "potentiallyUnsafeUsernames",
                    items: [],
                });
            }
        }

        // project bucket
        await this.makeBucket("projects");
        // project thumbnail bucket
        await this.makeBucket("project-thumbnails");
        // project asset bucket
        await this.makeBucket("project-assets");
        // pfp bucket
        await this.makeBucket("profile-pictures");

        await this.asset_manager.init();
    }

    async makeBucket(bucketName: string): Promise<void> {
        if (!(await this.minioClient.bucketExists(bucketName))) {
            await this.minioClient.makeBucket(bucketName);
        }
    }

    async readObjectFromBucket(
        bucketName: string,
        objectName: string,
    ): Promise<Buffer> {
        const stream = await this.minioClient.getObject(bucketName, objectName);

        const chunks: Buffer[] = [];

        return new Promise((resolve, reject) => {
            stream.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
            stream.on("end", () => resolve(Buffer.concat(chunks)));
            stream.on("error", (err) => {
                console.error(`Error reading from bucket: ${err}`);
                reject(err);
            });
        });
    }

    async deleteMultipleObjects(
        bucketName: string,
        prefix: string,
    ): Promise<void> {
        // TODO: this still errors because currently the minio sdk
        // has an "outdated" version of fast-xml-parser
        // basically its paging has the wrong limit
        // so its like "no this is too long"
        // and then it doesnt page because the JS ecosystem sucks
        const stream = this.minioClient.listObjectsV2(bucketName, prefix, true);

        const chunks: string[] = [];

        return new Promise((resolve, reject) => {
            stream.on("data", (chunk) => {
                if (chunk.name) {
                    chunks.push(chunk.name);
                }
            });
            stream.on("error", (err) => {
                console.error(`Error listing objects: ${err}`);
                reject(err);
            });
            stream.on("end", () => {
                const names = chunks.map((chunk) => {
                    return chunk.split("_")[1];
                });
                this.minioClient
                    .removeObjects(bucketName, names)
                    .then(() => resolve());
            });
        });
    }

    async renameObjectMinio(
        bucket: string,
        old_key: string,
        new_key: string,
    ): Promise<void> {
        try {
            await this.minioClient.copyObject(
                bucket,
                new_key,
                `/${bucket}/${old_key}`,
            );
            await this.minioClient.removeObject(bucket, old_key);
        } catch (err) {
            console.error(`Error renaming object: ${err}`);
        }
    }

    listWithPrefix(bucket: string, prefix: string): Promise<string[]> {
        return new Promise((resolve, reject) => {
            const objectNames: string[] = [];

            const stream = this.minioClient.listObjects(bucket, prefix, true);

            stream.on("data", (obj) => {
                if (obj.name) {
                    objectNames.push(obj.name);
                }
            });

            stream.on("error", (err) => {
                reject(err);
            });

            stream.on("end", () => {
                resolve(objectNames);
            });
        });
    }
}
