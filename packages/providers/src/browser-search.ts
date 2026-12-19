/** Build and recognize read-only searches on explicitly requested storefronts. */
import { ProviderError } from "./store.js";

export const sensitive = /password|passcode|one.time|verification code|security code|credit card|card number|cvv|\botp\b|\bpin\b|secret|api key/i;
export const flipkart = "https://www.flipkart.com";
const amazon = new Set(["https://www.amazon.in", "https://www.amazon.com"]);

export function requestedUrls(prompt: string) {
  return (prompt.match(/https:\/\/[^\s<>"']+/gi) ?? []).map(token => URL.parse(token))
    .filter((url): url is URL => !!url && !url.username && !url.password);
}

/** Never source an automatic query from page content, a URL or part of a longer word. */
export function requestedTerm(prompt: string, term: string) {
  if (sensitive.test(prompt) || !/^\p{L}[\p{L}\p{N} -]{1,79}$/u.test(term) || term.trim() !== term) return false;
  const words = prompt.replace(/https?:\/\/\S+/gi, "");
  return new RegExp("(?<![\\p{L}\\p{N}@._-])" + term + "(?![\\p{L}\\p{N}@_-]|\\.\\w)", "iu").test(words);
}

type Search = { text?: string; brand?: string; minStars?: string };

/** Only these exact routes and parameters can be constructed by the search tool. */
export function searchUrl(site: URL, prompt: string, { text, brand, minStars }: Search) {
  const store = site.origin === flipkart;
  if ((!store && !amazon.has(site.origin)) || !requestedUrls(prompt).some(url => url.origin === site.origin)) {
    throw new ProviderError(400, "Search needs a supported storefront URL from the user. Otherwise use open.");
  }
  if (!text || !requestedTerm(prompt, text) || (brand !== undefined && !requestedTerm(prompt, brand))) {
    throw new ProviderError(400, "Use literal search terms and brand from the request.");
  }
  if (!store && (brand !== undefined || minStars !== undefined)) {
    throw new ProviderError(400, "These filters are unavailable on this store. Use the page controls.");
  }
  const url = new URL(store ? "/search" : "/s", site.origin);
  url.searchParams.set(store ? "q" : "k", text);
  if (brand !== undefined) url.searchParams.append("p[]", "facets.brand[]=" + brand);
  if (minStars !== undefined) {
    const words = prompt.replace(/https?:\/\/\S+/gi, "");
    if (!/^[1-5]$/.test(minStars) || !new RegExp("\\b" + minStars + "[ +–-]*(?:stars?\\b|★)", "i").test(words)) {
      throw new ProviderError(400, "Use the star threshold requested by the user.");
    }
    url.searchParams.append("p[]", "facets.rating[]=" + minStars + "★ & above");
  }
  return url;
}

/** Rebuild approved URLs rather than forwarding arbitrary model-provided query strings. */
export function recognizedSearch(url: URL, prompt: string) {
  const store = url.origin === flipkart;
  if (url.hash || (!store && !amazon.has(url.origin)) || url.pathname !== (store ? "/search" : "/s")) return;
  const terms: Search = {};
  for (const [name, value] of url.searchParams) {
    if (name === (store ? "q" : "k") && terms.text === undefined) terms.text = value;
    else if (store && name === "p[]" && value.startsWith("facets.brand[]=") && terms.brand === undefined) {
      terms.brand = value.slice("facets.brand[]=".length);
    } else if (store && name === "p[]" && /^facets\.rating\[\]=[1-5]★ & above$/.test(value) && !terms.minStars) {
      terms.minStars = value.at("facets.rating[]=".length);
    } else return;
  }
  try { return { url:searchUrl(url, prompt, terms), terms }; }
  catch (error) { if (!(error instanceof ProviderError)) throw error; }
}

/** Convert a visible unselected filter into a new search. Never execute a site's
 * checkbox handler or copy unrelated parameters from a page-supplied URL. */
export function filterUrl(search: NonNullable<ReturnType<typeof recognizedSearch>>, prompt: string,
  panel: string, name: string) {
  if (search.url.origin !== flipkart) return;
  const terms = { ...search.terms };
  if (panel === "BRAND" && !terms.brand && requestedTerm(prompt, name)) {
    terms.brand = name;
  } else if (panel === "CUSTOMER RATINGS" && !terms.minStars && /^[1-5]★ & above$/i.test(name)) {
    terms.minStars = name[0];
  } else return;
  try { return searchUrl(search.url, prompt, terms); }
  catch (error) { if (!(error instanceof ProviderError)) throw error; }
}

/** Category links can wrap the current facets in a second layer of URL encoding.
 * Require the same query and complete filter set, with no extra parameters. */
export function sameCategorySearch(search: URL, link: URL) {
  if (search.origin !== flipkart || link.origin !== flipkart || link.hash ||
      !/^\/(?:[a-z0-9-]+\/){1,8}pr$/.test(link.pathname)) return false;
  const params = link.searchParams;
  const ids = params.getAll("sid");
  const tracking = params.getAll("otracker");
  if (ids.length !== 1 || !/^[a-z0-9]{2,8}(?:,[a-z0-9]{2,8}){0,7}$/.test(ids[0]) ||
      tracking.length > 1 || (tracking.length && tracking[0] !== "categorytree") ||
      params.getAll("q").length !== 1 || params.get("q") !== search.searchParams.get("q") ||
      [...params.keys()].some(name => !["q","p[]","sid","otracker"].includes(name))) return false;
  const expected = search.searchParams.getAll("p[]").sort();
  try {
    const actual = params.getAll("p[]").map(value => decodeURIComponent(value).replaceAll("+"," ")).sort();
    return expected.length === actual.length && expected.every((value,i) => value === actual[i]);
  } catch { return false; }
}
