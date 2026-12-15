// For the source guards that read a split panel as its frame plus its step folder
// (planPanelsA, planPanelsB). A panel split later and left out of their STEP_FOLDERS
// would pass every rule vacuously, since its frame no longer holds the markup, so each
// suite compares its map with what the panel imports.

/** Folders and files every plan panel may import from that aren't its own steps. */
const NOT_STEPS = [/^shared\//, /^demand\/TargetPlanDemandOverlay\.svelte$/];

/** The folders under plans/ that a panel's source imports its own step components from. */
export function stepFoldersImported(panelSource: string): string[] {
	const paths = panelSource.matchAll(/from\s+'(?:\.\/|#lib\/components\/plans\/)([\w-]+\/[^']+\.svelte)'/g);
	const folders = [...paths]
		.map(([, path]) => path)
		.filter((path) => !NOT_STEPS.some((shared) => shared.test(path)))
		.map((path) => path.split('/')[0]);
	return [...new Set(folders)];
}
