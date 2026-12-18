import { Octokit } from "octokit";
import { parseGithubUrl } from "./utils";

const octokit = new Octokit({
    auth: process.env.GITHUB_TOKEN,
});

export const getDefaultBranch = async (
  githubUrl: string,
): Promise<string> => {
  const { owner, repo } = parseGithubUrl(githubUrl);
  const { data } = await octokit.rest.repos.get({
    owner,
    repo,
  });

  return data.default_branch || "main";
};