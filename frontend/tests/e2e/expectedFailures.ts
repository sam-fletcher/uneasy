/**
 * The failed requests one e2e test says it is about to cause, and the console
 * lines that account for them: what `expectFailedRequest` (fixtures.ts) records.
 *
 * Chrome writes a red "Failed to load resource" line for every 4xx/5xx a page's own
 * fetch gets, and the guard fails a test on it. A spec that causes a failure (faked, or a
 * refusal it provokes) declares it first. A declaration is narrower than an entry in allowedConsoleErrors.ts: it
 * covers only Chrome's own line, for one status (or an aborted request) on one path,
 * `times` times within the one test; and a declared failure that never happens
 * fails the test too, so a stale one cannot go on hiding things.
 *
 * Plain data and matching, with no Playwright in it, so that
 * src/lib/expectedFailures.test.ts (part of `make check-fast`) can pin it.
 */
import { GENERIC_LINES } from './allowedConsoleErrors';

export interface ExpectedFailure {
	/** The HTTP status Chrome reports, or 'aborted' for a request the spec aborts with `route.abort()`. */
	status: number | 'aborted';
	/** Matched against the request's path alone (no host, no query). It must name one route: see `refusal`. */
	path: RegExp;
	/** How many lines this covers, and must see. Default 1. */
	times?: number;
}

/** What the guard knows about one `console.error`: its text, where it says it came from, and how many
 *  console arguments it had. Chrome's own network lines have none; an app's `console.error` always has some. */
export interface ConsoleLine {
	text: string;
	url: string;
	args: number;
}

const STATUS_LINE = /^Failed to load resource: the server responded with a status of (\d{3}) \([^)]*\)$/;
/** Chrome's line for `route.abort()`'s default. Another abort code (`connectionrefused`, say) is not covered. */
const ABORTED_LINE = 'Failed to load resource: net::ERR_FAILED';

function statusOf(text: string): number | 'aborted' | null {
	if (text === ABORTED_LINE) return 'aborted';
	const m = STATUS_LINE.exec(text);
	return m ? Number(m[1]) : null;
}

function pathOf(url: string): string | null {
	try {
		return new URL(url).pathname;
	} catch {
		return null; // not a URL: no network line lacks one
	}
}

/**
 * The only shapes a declared path may have, each to a closing `$`: `/api/`, then literal
 * text, `\/`, `\d+` and `(a|b)` of non-empty literals; or one of the build's code chunks
 * by its whole name (a hash, so a spec reads it off the request it is about to abort).
 * Nothing here can be left out or match an open run of characters, so a path names one route.
 */
const ONE_ROUTE =
	/^\^?\\\/(?:api\\\/(?:\\\/|[\w-]|\\d\+|\([\w-]+(?:\|[\w-]+)*\))*|_app\\\/immutable\\\/chunks\\\/[\w-]+\\\.js)\$$/;

/** Why this path may not be declared, or null when it names one route. */
function refusal({ status, path }: ExpectedFailure): string | null {
	const { source, flags } = path;
	if (flags !== '') return `it has the flag "${flags}" (with g or y, a match depends on the one before)`;
	if (!ONE_ROUTE.test(source))
		return 'write /api/ to $ with only literal text, \\d+ for an id and (a|b) for a choice of words, or one chunk by name';
	for (const line of GENERIC_LINES) {
		const [, text, url] = /^(.*?) @ (.*)$/.exec(line) ?? [];
		if (url === undefined) continue;
		const generic = pathOf(url)!;
		if (statusOf(text) === status && path.test(generic)) return `it matches ${generic}, a route no one test is about`;
	}
	return null;
}

const nameOf = (d: ExpectedFailure) => `status ${d.status} on ${d.path}`;

/** One test's declarations. */
export class ExpectedFailures {
	private readonly declared: { failure: ExpectedFailure; times: number; seen: number }[] = [];

	/** Records that `times` failures are coming; throws when what is declared is not one route. */
	declare(failure: ExpectedFailure): void {
		const { status, times = 1 } = failure;
		if (status !== 'aborted' && !(Number.isInteger(status) && status >= 400 && status <= 599))
			throw new Error(`expectFailedRequest: ${status} is not a 4xx or 5xx status, or 'aborted'`);
		if (!(Number.isInteger(times) && times >= 1)) throw new Error(`expectFailedRequest: times must be 1 or more`);
		const why = refusal(failure);
		if (why) throw new Error(`expectFailedRequest: ${failure.path} is refused: ${why}`);
		this.declared.push({ failure, times, seen: 0 });
	}

	/** Whether this console.error is one declared, using up one of its `times`. */
	claim(line: ConsoleLine): boolean {
		if (line.args !== 0) return false;
		const status = statusOf(line.text);
		const path = pathOf(line.url);
		if (status === null || path === null) return false;
		const d = this.declared.find((d) => d.seen < d.times && d.failure.status === status && d.failure.path.test(path));
		if (!d) return false;
		d.seen++;
		return true;
	}

	/** One line for each declared failure not seen as many times as it was declared. */
	unmet(): string[] {
		return this.declared
			.filter((d) => d.seen < d.times)
			.map((d) => `${nameOf(d.failure)}: declared ${d.times} time(s), seen ${d.seen}`);
	}
}
