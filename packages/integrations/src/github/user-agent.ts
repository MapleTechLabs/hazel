/**
 * The `User-Agent` of our requests to GitHub, whose REST API refuses one without it; a Worker adds none.
 *
 * @see https://docs.github.com/en/rest/using-the-rest-api/getting-started-with-the-rest-api#user-agent
 */
export const GITHUB_USER_AGENT = "Hazel"
