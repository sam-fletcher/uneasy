// muteWords.ts — the lengths a mute can be, and the words for the day one ends.
//
// A mute lasts exactly that many days of 24 hours from the tap, and its days
// are read in the player's own zone (DECISIONS, "Quieter reminders"). The
// names are spelled here rather than taken from Intl, whose short months
// differ between engines ("Sep" in one, "Sept" in another).

export const MUTE_LENGTHS = [
	{ days: 3, label: '3 days' },
	{ days: 7, label: '1 week' },
	{ days: 21, label: '3 weeks' },
] as const;

export type MuteDays = (typeof MUTE_LENGTHS)[number]['days'];

const DAY_MS = 86_400_000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Whether a mute that ends at `until` is still running. */
export function isMuted(until: string | null | undefined, now: number): boolean {
	// Absent as well as null: a profile snapshot cached by an older build has no such field.
	return until != null && Date.parse(until) > now;
}

/** When a mute of this many days, set at `now`, ends. */
export function muteEnd(days: MuteDays, now: number): number {
	return now + days * DAY_MS;
}

/** "1 Jan". */
function dateName(at: number): string {
	const d = new Date(at);
	return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** "Fri 1 Jan". */
function dayName(at: number): string {
	return `${WEEKDAYS[new Date(at).getDay()]} ${dateName(at)}`;
}

/** "1 Jan", for the lines that have the struck bell in front of them: with the
 *  weekday too they wrap on a phone (DECISIONS, "Quieter reminders"). */
export function untilDate(until: string): string {
	return dateName(Date.parse(until));
}

/** Calendar days from one instant's date to another's, in the player's zone.
 *  Counted on the dates, not the hours, so a clock change can't move it. */
function calendarDays(from: number, to: number): number {
	const date = (at: number) => {
		const d = new Date(at);
		return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
	};
	return Math.round((date(to) - date(from)) / DAY_MS);
}

/** What a length's button says on its right: "until Mon" within six days, where
 *  a weekday alone can only mean one day, else "until Fri 1 Jan". */
export function untilWords(end: number, now: number): string {
	return calendarDays(now, end) <= 6 ? `until ${WEEKDAYS[new Date(end).getDay()]}` : `until ${dayName(end)}`;
}

/** The sheet's title while a mute runs. */
export function mutedTitle(until: string): string {
	return `Muted until ${dayName(Date.parse(until))}`;
}
