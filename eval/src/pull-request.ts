// This code is partially derived from https://github.com/int128/comment-action/blob/main/src/comment.ts

import * as core from "@actions/core";
import { getExecOutput } from "@actions/exec";
import * as github from "@actions/github";
import { createHash } from "node:crypto";

type Octokit = ReturnType<typeof github.getOctokit>;

type PullRequest = {
  owner: string;
  repo: string;
  issue_number: number;
};

/** Creates or updates the comment on each associated PR and returns their URLs. */
export async function upsertComment(
  text: string | ((pullNumber: number) => string),
): Promise<string[]> {
  const githubToken = core.getInput("github_token");
  const octokit = github.getOctokit(githubToken);

  const prs = await inferPullRequestsFromContext(octokit);

  return Promise.all(
    prs.map(pr =>
      createOrUpdateComment(
        octokit,
        pr,
        typeof text === "string" ? text : text(pr.issue_number),
      ),
    ),
  );
}

export async function getEvaluatedCommit(root: string) {
  try {
    const { stdout } = await getExecOutput("git", ["rev-parse", "HEAD"], {
      cwd: root || ".",
      silent: true,
    });
    return stdout.trim();
  } catch (error) {
    core.debug(`Could not resolve the evaluated commit: ${error}`);
    return undefined;
  }
}

export async function publishArtifact(
  report: string,
  evaluatedCommit?: string,
) {
  const octokit = github.getOctokit(core.getInput("github_token"));
  const prs = await inferPullRequestsFromContext(octokit);
  const links = new Map<number, string>();
  if (!prs.length) return links;

  const key = core.getInput("step_key", { required: true });
  const label = key
    .replace(/[^a-zA-Z0-9._-]+/g, " ")
    .trim()
    .slice(0, 180);
  const hash = createHash("sha256").update(key).digest("hex").slice(0, 16);
  // GitHub does not let an existing Markdown artifact change its type.
  const name = label
    ? `Braintrust eval report - ${label} - ${hash}`
    : `Braintrust eval report - ${hash}`;
  const { context } = github;
  const prHead = context.payload.pull_request?.head?.sha;
  // GitHub shows reports for the PR head by default. Record the tested merge
  // commit in the body when actions/checkout used GitHub's synthetic merge.
  const commit =
    context.eventName === "pull_request" && evaluatedCommit === context.sha
      ? (prHead ?? evaluatedCommit)
      : evaluatedCommit;
  await Promise.all(
    prs.map(async pr => {
      try {
        const { data } = await octokit.request<{ number: number }>({
          method: "PUT",
          url: "/repos/{owner}/{repo}/pulls/{pull_number}/artifacts/{identifier}",
          owner: pr.owner,
          repo: pr.repo,
          pull_number: pr.issue_number,
          identifier: name,
          type: "embedded_html",
          body: report,
          commit_oid: commit,
          headers: { "X-GitHub-Api-Version": "2026-03-10" },
        });
        if (!Number.isSafeInteger(data.number) || data.number < 1) {
          core.warning(
            `PR artifact for #${pr.issue_number} returned no artifact number.`,
          );
          return;
        }
        const server = context.serverUrl.replace(/\/$/, "");
        links.set(
          pr.issue_number,
          `${server}/${pr.owner}/${pr.repo}/pull/${pr.issue_number}/artifacts/${data.number}`,
        );
      } catch (error) {
        core.warning(
          `PR artifact for #${pr.issue_number} could not be published: ${error}`,
        );
      }
    }),
  );
  return links;
}

const createOrUpdateComment = async (
  octokit: Octokit,
  pullRequest: PullRequest,
  body: string,
): Promise<string> => {
  const stepKey = core.getInput("step_key", { required: true });
  const commentKey = `<!-- braintrust_bot_comment ${stepKey} -->`;
  const comment = await findComment(octokit, pullRequest, commentKey);
  if (!comment) {
    const { data: created } = await octokit.rest.issues.createComment({
      owner: pullRequest.owner,
      repo: pullRequest.repo,
      issue_number: pullRequest.issue_number,
      body: `${body}\n${commentKey}`,
    });
    return created.html_url;
  }

  const { data: updated } = await octokit.rest.issues.updateComment({
    owner: pullRequest.owner,
    repo: pullRequest.repo,
    comment_id: comment.id,
    body: `${body}\n${commentKey}`,
  });
  core.info(`Updated the comment ${updated.html_url}`);
  return updated.html_url;
};

type Comment = {
  id: number;
  body: string;
  html_url: string;
};

const findComment = async (
  octokit: Octokit,
  pullRequest: PullRequest,
  key: string,
): Promise<Comment | undefined> => {
  let viewer: string | undefined;
  for await (const { data: comments } of octokit.paginate.iterator(
    octokit.rest.issues.listComments,
    { ...pullRequest, sort: "created", direction: "desc", per_page: 100 },
  )) {
    for (const comment of comments) {
      if (!comment.body?.endsWith(key)) continue;
      viewer ??= (
        await octokit.graphql<{ viewer: { login: string } }>(
          "{ viewer { login } }",
        )
      ).viewer.login;
      if (comment.user?.login === viewer)
        return { ...comment, body: comment.body };
    }
  }
};

const inferPullRequestsFromContext = async (
  octokit: Octokit,
): Promise<PullRequest[]> => {
  const { context } = github;
  if (Number.isSafeInteger(context.issue.number)) {
    core.debug(`Use #${context.issue.number} from the current context`);
    return [
      {
        owner: context.repo.owner,
        repo: context.repo.repo,
        issue_number: context.issue.number,
      },
    ];
  }

  core.debug(`List pull requests associated with sha ${context.sha}`);
  const pulls = await octokit.rest.repos.listPullRequestsAssociatedWithCommit({
    owner: context.repo.owner,
    repo: context.repo.repo,
    commit_sha: context.sha,
  });
  for (const pull of pulls.data) {
    core.debug(`  #${pull.number}: ${pull.title}`);
  }
  return pulls.data.map(p => ({
    owner: context.repo.owner,
    repo: context.repo.repo,
    issue_number: p.number,
  }));
};
