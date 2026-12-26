import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(__dirname, 'config.json');
const OUTPUT_DIR = path.join(__dirname, 'data');
const OUTPUT_PATH = path.join(OUTPUT_DIR, 'github.json');
const GRAPHQL_ENDPOINT = 'https://api.github.com/graphql';

async function graphqlRequest(token, query, variables = {}) {
  const response = await fetch(GRAPHQL_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'phungcamtann-profile-cards'
    },
    body: JSON.stringify({ query, variables })
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`GitHub GraphQL HTTP ${response.status}: ${body}`);
  }

  const payload = await response.json();
  if (payload.errors?.length) {
    throw new Error(`GitHub GraphQL error: ${payload.errors.map((e) => e.message).join('; ')}`);
  }

  return payload.data;
}

const USER_OVERVIEW_QUERY = `
  query UserOverview($login: String!, $after: String) {
    user(login: $login) {
      login
      createdAt
      followers { totalCount }
      pullRequests { totalCount }
      issues { totalCount }
      contributionsCollection {
        totalCommitContributions
        restrictedContributionsCount
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              date
              contributionCount
              contributionLevel
              weekday
            }
          }
        }
      }
      repositories(
        ownerAffiliations: OWNER
        first: 100
        after: $after
        orderBy: { field: UPDATED_AT, direction: DESC }
      ) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes {
          isFork
          stargazerCount
          languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
            edges {
              size
              node { name color }
            }
          }
        }
      }
    }
  }
`;

const REPOS_PAGE_QUERY = `
  query UserReposPage($login: String!, $after: String!) {
    user(login: $login) {
      repositories(
        ownerAffiliations: OWNER
        first: 100
        after: $after
        orderBy: { field: UPDATED_AT, direction: DESC }
      ) {
        pageInfo { hasNextPage endCursor }
        nodes {
          isFork
          stargazerCount
          languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
            edges {
              size
              node { name color }
            }
          }
        }
      }
    }
  }
`;

function computeStreaks(weeks) {
  const days = weeks
    .flatMap((week) => week.contributionDays)
    .sort((a, b) => a.date.localeCompare(b.date));

  let longest = { count: 0, start: null, end: null };
  let running = { count: 0, start: null, end: null };

  for (const day of days) {
    if (day.contributionCount > 0) {
      if (running.count === 0) running = { count: 1, start: day.date, end: day.date };
      else {
        running.count += 1;
        running.end = day.date;
      }
      if (running.count >= longest.count) longest = { ...running };
    } else {
      running = { count: 0, start: null, end: null };
    }
  }

  let current = { count: 0, start: null, end: null };
  if (days.length > 0) {
    let idx = days.length - 1;
    if (days[idx].contributionCount === 0 && idx > 0 && days[idx - 1].contributionCount > 0) {
      idx -= 1;
    }
    if (days[idx].contributionCount > 0) {
      const end = days[idx].date;
      let start = end;
      let count = 0;
      while (idx >= 0 && days[idx].contributionCount > 0) {
        start = days[idx].date;
        count += 1;
        idx -= 1;
      }
      current = { count, start, end };
    }
  }

  return { current, longest };
}

async function fetchAllYearCommits(token, login, createdAtIso) {
  const startYear = new Date(createdAtIso).getUTCFullYear();
  const currentYear = new Date().getUTCFullYear();
  const aliases = [];

  for (let year = startYear; year <= currentYear; year += 1) {
    aliases.push(
      `y${year}: contributionsCollection(from: "${year}-01-01T00:00:00Z", to: "${year}-12-31T23:59:59Z") { totalCommitContributions restrictedContributionsCount }`
    );
  }

  const data = await graphqlRequest(
    token,
    `query AllYearCommits($login: String!) { user(login: $login) { ${aliases.join(' ')} } }`,
    { login }
  );

  let total = 0;
  for (let year = startYear; year <= currentYear; year += 1) {
    const bucket = data.user?.[`y${year}`];
    total += (bucket?.totalCommitContributions ?? 0) + (bucket?.restrictedContributionsCount ?? 0);
  }
  return total;
}

async function main() {
  const token = process.env.PROFILE_TOKEN?.trim() || process.env.GITHUB_TOKEN?.trim();
  if (!token) {
    console.log(
      '[fetch] Neither PROFILE_TOKEN nor GITHUB_TOKEN is set. Skipping GitHub API fetch without error (render.mjs will fall back to sample data).'
    );
    process.exit(0);
  }

  const config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
  const login = config.githubUsername;
  if (!login) throw new Error('Missing "githubUsername" in profile/config.json.');

  console.log(`[fetch] Querying public GitHub GraphQL data for "${login}"...`);
  const firstPage = await graphqlRequest(token, USER_OVERVIEW_QUERY, { login, after: null });
  const user = firstPage.user;
  if (!user) throw new Error(`GitHub user "${login}" was not found.`);

  const repoNodes = [...user.repositories.nodes];
  let pageInfo = user.repositories.pageInfo;
  while (pageInfo.hasNextPage && pageInfo.endCursor) {
    const nextData = await graphqlRequest(token, REPOS_PAGE_QUERY, {
      login,
      after: pageInfo.endCursor
    });
    repoNodes.push(...nextData.user.repositories.nodes);
    pageInfo = nextData.user.repositories.pageInfo;
  }

  let totalStars = 0;
  const languageMap = new Map();
  for (const repo of repoNodes) {
    totalStars += repo.stargazerCount ?? 0;
    if (repo.isFork) continue;
    for (const edge of repo.languages?.edges ?? []) {
      if (!edge?.node?.name || !edge.size) continue;
      const entry = languageMap.get(edge.node.name) ?? {
        name: edge.node.name,
        color: edge.node.color || null,
        size: 0
      };
      entry.size += edge.size;
      languageMap.set(edge.node.name, entry);
    }
  }

  const languages = [...languageMap.values()].sort((a, b) => b.size - a.size);
  const totalCommits = await fetchAllYearCommits(token, login, user.createdAt);
  const calendar = user.contributionsCollection.contributionCalendar;

  const output = {
    username: user.login,
    fetchedAt: new Date().toISOString(),
    isSample: false,
    stats: {
      commits: Math.max(
        totalCommits,
        (user.contributionsCollection.totalCommitContributions ?? 0) +
          (user.contributionsCollection.restrictedContributionsCount ?? 0)
      ),
      pullRequests: user.pullRequests.totalCount,
      issues: user.issues.totalCount,
      stars: totalStars,
      repos: user.repositories.totalCount,
      followers: user.followers.totalCount
    },
    languages,
    calendar: {
      totalContributions: calendar.totalContributions,
      weeks: calendar.weeks
    },
    streaks: computeStreaks(calendar.weeks)
  };

  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  await fs.writeFile(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  console.log(`[fetch] Saved GitHub profile data to ${path.relative(ROOT_DIR, OUTPUT_PATH)}.`);
}

main().catch((error) => {
  console.error('[fetch] Failed to fetch GitHub data:', error.message);
  process.exit(1);
});
