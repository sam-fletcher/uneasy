// How the app's stylesheets load, so that the loading title in app.html can be drawn
// before them (docs/style/loading-title.md).
//
// A stylesheet in <head> holds back the first paint of the whole page. So the built page
// asks for each as a print stylesheet, which holds back nothing, and turns it on for the
// screen once it is here; the app's first screen then waits for all of them, so it is
// never drawn unstyled. The links stay in <head>, in their order among themselves, so a
// route's stylesheet, added later at the end of <head>, still wins a tie over these.

/** For hooks.server.ts, which runs as the page is built (and in dev, where Vite adds no
 *  links). The links also move ahead of the script preloads: a browser fetches in the order
 *  it meets them, and the first screen waits for these. `fetchpriority` because
 *  Chromium otherwise asks for a print stylesheet at its lowest priority. */
export function deferStylesheets(html: string): string {
	const sheets: string[] = [];
	const rest = html.replace(/[ \t]*<link ([^>]*?)rel="stylesheet">\n?/g, (_, attrs: string) => {
		sheets.push(
			`\t\t<link ${attrs}rel="stylesheet" media="print" fetchpriority="high" data-app-styles ` +
				`onload="this.media='all';this.dataset.settled=''" onerror="this.dataset.settled=''">\n`,
		);
		return '';
	});
	const at = rest.search(/<link [^>]*?rel="modulepreload">/);
	const into = at === -1 ? rest.indexOf('</head>') : at;
	return into === -1 ? html : rest.slice(0, into) + sheets.join('') + rest.slice(into);
}

/** Resolves once every deferred stylesheet has loaded or failed. */
export async function stylesApplied(doc: Document): Promise<void> {
	const links = [...doc.querySelectorAll<HTMLLinkElement>('link[data-app-styles]')];
	await Promise.all(
		links.map(
			(link) =>
				new Promise<void>((done) => {
					if (link.dataset.settled !== undefined) return done();
					link.addEventListener('load', () => done(), { once: true });
					link.addEventListener('error', () => done(), { once: true });
				}),
		),
	);
}
