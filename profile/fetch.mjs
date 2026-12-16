// profile/fetch.mjs
// Reads public GitHub data for config.username through the GraphQL API and
// saves it to profile/data/github.json. Needs GITHUB_TOKEN.
// Without a token it prints a message and exits cleanly; render.mjs then uses sample data.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('GITHUB_TOKEN is not set, so nothing was fetched. Cards will use sample data.');
  process.exit(0);
}

const config = JSON.parse(await readFile(path.join(here, 'config.json'), 'utf8'));

// The contributions API takes at most one year, so the window is the last 365 days.
const to = new Date();
const from = new Date(to.getTime() - 365 * 24 * 3600 * 1000);

const query = `
query($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    login
    contributionsCollection(from: $from, to: $to) {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      contributionCalendar {
        weeks { contributionDays { date contributionCount } }
      }
    }
    repositories(first: 100, ownerAffiliations: OWNER, isFork: false, orderBy: { field: STARGAZERS, direction: DESC }) {
      totalCount
      nodes {
        name
        stargazerCount
        languages(first: 30, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name color } }
        }
      }
    }
  }
}`;

const res = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: {
    Authorization: `bearer ${token}`,
    'Content-Type': 'application/json',
    'User-Agent': 'profile-cards',
  },
  body: JSON.stringify({
    query,
    variables: { login: config.username, from: from.toISOString(), to: to.toISOString() },
  }),
});

const json = await res.json().catch(() => ({}));
if (!res.ok || json.errors) {
  console.error('GitHub API error:', json.errors ?? `HTTP ${res.status}`);
  process.exit(1);
}

const user = json.data?.user;
if (!user) {
  console.error(`No GitHub user named "${config.username}". Check username in profile/config.json.`);
  process.exit(1);
}

const cc = user.contributionsCollection;
const calendar = cc.contributionCalendar.weeks
  .flatMap((w) => w.contributionDays)
  .map((d) => ({ date: d.date, count: d.contributionCount }));

const repos = user.repositories.nodes;
const stars = repos.reduce((sum, r) => sum + r.stargazerCount, 0);

// Sum language sizes across the repos that were fetched.
const langMap = new Map();
for (const repo of repos) {
  for (const edge of repo.languages.edges) {
    const entry = langMap.get(edge.node.name) ?? { name: edge.node.name, size: 0, color: edge.node.color };
    entry.size += edge.size;
    langMap.set(edge.node.name, entry);
  }
}
const languages = [...langMap.values()].sort((a, b) => b.size - a.size);

const out = {
  fetchedAt: to.toISOString(),
  login: user.login,
  window: { from: from.toISOString(), to: to.toISOString() },
  commits: cc.totalCommitContributions,
  pullRequests: cc.totalPullRequestContributions,
  issues: cc.totalIssueContributions,
  stars,
  repos: user.repositories.totalCount,
  calendar,
  languages,
};

await mkdir(path.join(here, 'data'), { recursive: true });
await writeFile(path.join(here, 'data', 'github.json'), JSON.stringify(out, null, 2) + '\n');
console.log(`Saved profile/data/github.json for ${user.login}: ${out.commits} commits, ${out.repos} repos.`);
