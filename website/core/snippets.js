import { SOURCES } from "./sources.js?v=1";
import { GITHUB_ISSUER, InputError } from "./subject.js?v=1";
export const CLOUDS = ["aws", "gcp", "azure"];
export const CLOUD_NAMES = {
    aws: "AWS",
    gcp: "Google Cloud",
    azure: "Azure",
};
export const AWS_AUDIENCE = "sts.amazonaws.com";
export const AZURE_AUDIENCE = "api://AzureADTokenExchange";
export const GCP_SUBJECT_LIMIT = 127;
export const AZURE_SUBJECT_LIMIT = 600;
const json = (value) => JSON.stringify(value, null, 2);
function aws(subjects) {
    const prefix = "token.actions.githubusercontent.com";
    const policy = {
        Version: "2012-10-17",
        Statement: [
            {
                Effect: "Allow",
                Principal: {
                    Federated: `arn:aws:iam::ACCOUNT_ID:oidc-provider/${prefix}`,
                },
                Action: "sts:AssumeRoleWithWebIdentity",
                Condition: {
                    StringEquals: {
                        [`${prefix}:aud`]: AWS_AUDIENCE,
                        [`${prefix}:sub`]: subjects.length === 1 ? subjects[0] : subjects,
                    },
                },
            },
        ],
    };
    const notes = [
        `Replace ACCOUNT_ID. The audience ${AWS_AUDIENCE} is the one GitHub documents for aws-actions/configure-aws-credentials.`,
    ];
    if (subjects.length > 1) {
        notes.push("IAM accepts any one of the listed values. Remove the previous format once the repository uses the immutable one.");
    }
    return [
        {
            title: "IAM role trust policy",
            language: "json",
            body: json(policy),
            notes,
            sources: [SOURCES.awsRole, SOURCES.githubAws, SOURCES.awsLogic],
        },
    ];
}
function gcp(subjects) {
    const literal = (value) => `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
    const condition = subjects
        .map((subject) => `assertion.sub==${literal(subject)}`)
        .join(" || ");
    const tooLong = subjects.filter((sub) => sub.length > GCP_SUBJECT_LIMIT);
    const lengthNote = tooLong.map((sub) => `This subject has ${sub.length} characters. google.subject cannot exceed ${GCP_SUBJECT_LIMIT}, so google.subject=assertion.sub does not work for it; map google.subject to something shorter.`);
    const snippets = [
        {
            title: "Attribute condition",
            language: "cel",
            body: condition,
            notes: lengthNote,
            sources: [SOURCES.gcpPipelines, SOURCES.githubReference],
        },
    ];
    if (tooLong.length > 0) {
        return snippets;
    }
    // Shell quoting is only safe to generate for plain text.
    if (!subjects.some((subject) => /["$`\\!']/.test(subject))) {
        snippets.push({
            title: "Create the provider with gcloud",
            language: "shell",
            body: [
                "gcloud iam workload-identity-pools providers create-oidc PROVIDER_ID \\",
                '    --location="global" \\',
                '    --workload-identity-pool="POOL_ID" \\',
                `    --issuer-uri="${GITHUB_ISSUER}/" \\`,
                '    --attribute-mapping="google.subject=assertion.sub" \\',
                `    --attribute-condition="${condition}"`,
            ].join("\n"),
            notes: ["Replace PROVIDER_ID and POOL_ID."],
            sources: [SOURCES.gcpPipelines],
        });
    }
    snippets.push({
        title: subjects.length === 1
            ? "IAM principal for this subject"
            : "IAM principals",
        language: "text",
        body: subjects
            .map((subject) => `principal://iam.googleapis.com/projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/POOL_ID/subject/${subject}`)
            .join("\n"),
        notes: [
            "Grant roles to this member. Use the project number, not the project ID. It relies on google.subject=assertion.sub.",
        ],
        sources: [SOURCES.gcpPipelines, SOURCES.gcpFederation],
    });
    return snippets;
}
function azure(subjects) {
    return subjects.map((subject) => {
        const immutable = /^repo:[^/@]+@\d+\//.test(subject);
        const notes = [
            "Save as credential.json, then: az ad app federated-credential create --id APPLICATION_OBJECT_ID --parameters ./credential.json",
        ];
        if (subjects.length > 1) {
            notes.push("Azure takes one subject per credential, so keep both credentials until the move is done.");
        }
        if (subject.length > AZURE_SUBJECT_LIMIT) {
            notes.push(`This subject has ${subject.length} characters. Azure allows ${AZURE_SUBJECT_LIMIT}.`);
        }
        return {
            title: subjects.length > 1
                ? `Federated credential, ${immutable ? "immutable" : "previous"} format`
                : "Federated credential",
            language: "json",
            body: json({
                name: immutable ? "github-actions-immutable" : "github-actions",
                issuer: GITHUB_ISSUER,
                subject,
                audiences: [AZURE_AUDIENCE],
            }),
            notes,
            sources: [SOURCES.azureTrust, SOURCES.azureImmutable],
        };
    });
}
/** Policy text that accepts exactly the given subjects. */
export function snippets(cloud, subjects) {
    if (subjects.length === 0) {
        throw new InputError("There is no subject to write a policy for.");
    }
    return { aws, gcp, azure }[cloud](subjects);
}
