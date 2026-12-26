import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(__dirname, 'config.json');
const OUTPUT_DIR = path.join(__dirname, 'data');
const OUTPUT_PATH = path.join(OUTPUT_DIR, 'github.json');
const GRAPHQL_ENDPOINT = 'https://api.github.com/graphql';

async function appendSummary(line) {
  console.log(line);
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    try {
      await fs.appendFile(summaryPath, `${line}\n`, 'utf8');
    } catch {
      // Ignore step summary write errors outside Actions
    }
  }
}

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
    throw new Error(`HTTP ${response.status}: ${body.slice(0, 240)}`);
  }

  const payload = await response.json();
  if (payload.errors?.length) {
    throw new Error(payload.errors.map((e) => e.message).join('; '));
  }

  return payload.data;
}

const CALENDAR_FRAGMENT = `
  login
  createdAt
  followers { totalCount }
  contributionsCollection {
    totalCommitContributions
    totalPullRequestContributions
    totalIssueContributions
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
      isPrivate
      stargazerCount
      languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
        edges {
          size
          node { name color }
        }
      }
    }
  }
`;

const VIEWER_OVERVIEW_QUERY = `
  query ViewerOverview($after: String) {
    subject: viewer {
      ${CALENDAR_FRAGMENT}
    }
  }
`;

const USER_OVERVIEW_QUERY = `
  query UserOverview($login: String!, $after: String) {
    subject: user(login: $login) {
      ${CALENDAR_FRAGMENT}
    }
  }
`;

const VIEWER_REPOS_PAGE_QUERY = `
  query ViewerReposPage($after: String!) {
    subject: viewer {
      repositories(
        ownerAffiliations: OWNER
        first: 100
        after: $after
        orderBy: { field: UPDATED_AT, direction: DESC }
      ) {
        pageInfo { hasNextPage endCursor }
        nodes {
          isFork
          isPrivate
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

const USER_REPOS_PAGE_QUERY = `
  query UserReposPage($login: String!, $after: String!) {
    subject: user(login: $login) {
      repositories(
        ownerAffiliations: OWNER
        first: 100
        after: $after
        orderBy: { field: UPDATED_AT, direction: DESC }
      ) {
        pageInfo { hasNextPage endCursor }
        nodes {
          isFork
          isPrivate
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

async function fetchAllYearTotals(token, login, createdAtIso, useViewer) {
  const startYear = new Date(createdAtIso).getUTCFullYear();
  const currentYear = new Date().getUTCFullYear();
  const aliases = [];

  for (let year = startYear; year <= currentYear; year += 1) {
    aliases.push(
      `y${year}: contributionsCollection(from: "${year}-01-01T00:00:00Z", to: "${year}-12-31T23:59:59Z") {
        totalCommitContributions
        totalPullRequestContributions
        totalIssueContributions
        restrictedContributionsCount
      }`
    );
  }

  const query = useViewer
    ? `query AllYearsViewer { subject: viewer { ${aliases.join('\n')} } }`
    : `query AllYearsUser($login: String!) { subject: user(login: $login) { ${aliases.join('\n')} } }`;

  const data = await graphqlRequest(token, query, useViewer ? {} : { login });

  let commits = 0;
  let pullRequests = 0;
  let issues = 0;
  for (let year = startYear; year <= currentYear; year += 1) {
    const b = data.subject?.[`y${year}`];
    commits += (b?.totalCommitContributions ?? 0) + (b?.restrictedContributionsCount ?? 0);
    pullRequests += b?.totalPullRequestContributions ?? 0;
    issues += b?.totalIssueContributions ?? 0;
  }

  return { commits, pullRequests, issues };
}

async function fetchDirectIssueAndPrCounts(token, login) {
  // Fine-grained PATs block User.issues & User.pullRequests globally; treat as optional enrichment
  try {
    const data = await graphqlRequest(
      token,
      `query DirectCounts($login: String!) {
        user(login: $login) {
          pullRequests { totalCount }
          issues { totalCount }
        }
      }`,
      { login }
    );
    return {
      pullRequests: data.user?.pullRequests?.totalCount ?? 0,
      issues: data.user?.issues?.totalCount ?? 0
    };
  } catch {
    return { pullRequests: 0, issues: 0 };
  }
}

async function collectProfileData(token, login, useViewer, fallbackToken) {
  const firstPage = await graphqlRequest(
    token,
    useViewer ? VIEWER_OVERVIEW_QUERY : USER_OVERVIEW_QUERY,
    useViewer ? { after: null } : { login, after: null }
  );

  const subject = firstPage.subject;
  if (!subject) {
    throw new Error(`GitHub user "${login}" was not found.`);
  }
  if (useViewer && subject.login.toLowerCase() !== login.toLowerCase()) {
    throw new Error(
      `PROFILE_TOKEN belongs to "${subject.login}", expected "${login}".`
    );
  }

  const repoNodes = [...subject.repositories.nodes];
  let pageInfo = subject.repositories.pageInfo;
  while (pageInfo.hasNextPage && pageInfo.endCursor) {
    const nextData = await graphqlRequest(
      token,
      useViewer ? VIEWER_REPOS_PAGE_QUERY : USER_REPOS_PAGE_QUERY,
      useViewer ? { after: pageInfo.endCursor } : { login, after: pageInfo.endCursor }
    );
    repoNodes.push(...nextData.subject.repositories.nodes);
    pageInfo = nextData.subject.repositories.pageInfo;
  }

  let totalStars = 0;
  let privateRepoCount = 0;
  const languageMap = new Map();

  for (const repo of repoNodes) {
    if (repo.isPrivate) privateRepoCount += 1;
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
  const yearTotals = await fetchAllYearTotals(token, login, subject.createdAt, useViewer);
  const directPrimary = await fetchDirectIssueAndPrCounts(token, login);
  const directPublic =
    fallbackToken && fallbackToken !== token
      ? await fetchDirectIssueAndPrCounts(fallbackToken, login)
      : { pullRequests: 0, issues: 0 };

  const calendar = subject.contributionsCollection.contributionCalendar;
  const rollingCommits =
    (subject.contributionsCollection.totalCommitContributions ?? 0) +
    (subject.contributionsCollection.restrictedContributionsCount ?? 0);

  await appendSummary(
    `[fetch] Mode=${useViewer ? 'PROFILE_TOKEN (viewer + private repos)' : 'GITHUB_TOKEN (public)'} | repos=${repoNodes.length} (private=${privateRepoCount}) | calendarTotal=${calendar.totalContributions}`
  );
  console.log(
    `::notice::Profile fetch mode=${useViewer ? 'PROFILE_TOKEN' : 'GITHUB_TOKEN'}, repos=${repoNodes.length} (private=${privateRepoCount}), contributions=${calendar.totalContributions}`
  );

  return {
    username: subject.login,
    fetchedAt: new Date().toISOString(),
    isSample: false,
    stats: {
      commits: Math.max(yearTotals.commits, rollingCommits),
      pullRequests: Math.max(
        yearTotals.pullRequests,
        directPrimary.pullRequests,
        directPublic.pullRequests
      ),
      issues: Math.max(yearTotals.issues, directPrimary.issues, directPublic.issues),
      stars: totalStars,
      repos: subject.repositories.totalCount,
      followers: subject.followers.totalCount
    },
    languages,
    calendar: {
      totalContributions: calendar.totalContributions,
      weeks: calendar.weeks
    },
    streaks: computeStreaks(calendar.weeks)
  };
}

async function main() {
  const profileToken = process.env.PROFILE_TOKEN?.trim();
  const githubToken = process.env.GITHUB_TOKEN?.trim();

  if (!profileToken && !githubToken) {
    console.log(
      '[fetch] Neither PROFILE_TOKEN nor GITHUB_TOKEN is set. Skipping GitHub API fetch without error (render.mjs will fall back to sample data).'
    );
    process.exit(0);
  }

  const config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
  const login = config.githubUsername;
  if (!login) throw new Error('Missing "githubUsername" in profile/config.json.');

  let output = null;

  if (profileToken) {
    try {
      await appendSummary(`[fetch] Querying authenticated viewer data for "${login}" via PROFILE_TOKEN...`);
      output = await collectProfileData(profileToken, login, true, githubToken);
    } catch (err) {
      const cleanMsg = String(err.message || err).replace(/[\r\n]+/g, ' ').slice(0, 180);
      console.log(`::warning::PROFILE_TOKEN query failed (${cleanMsg}); falling back to GITHUB_TOKEN.`);
      await appendSummary(
        `[fetch] WARNING: PROFILE_TOKEN query failed (${cleanMsg}). Falling back to GITHUB_TOKEN public query.`
      );
    }
  } else {
    console.log('::notice::PROFILE_TOKEN secret is empty in this job; using GITHUB_TOKEN.');
  }

  if (!output) {
    const fallback = githubToken || profileToken;
    await appendSummary(`[fetch] Querying public GitHub GraphQL data for "${login}"...`);
    output = await collectProfileData(fallback, login, false, null);
  }

  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  await fs.writeFile(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  console.log(`[fetch] Saved GitHub profile data to ${path.relative(ROOT_DIR, OUTPUT_PATH)}.`);
}

main().catch((error) => {
  console.error('[fetch] Failed to fetch GitHub data:', error.message);
  process.exit(1);
});
