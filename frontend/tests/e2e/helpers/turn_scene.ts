import { expect, type APIRequestContext } from '@playwright/test';

/**
 * Sets and ends the focus player's turn scene, as that player, unless the table is
 * already past it.
 *
 * The server opens prepare-plan and refresh-assets only once the turn's scene is
 * over (row state post_scene_action), as in play; a game seeded straight onto a row
 * has to run one first. The scene is a placeholder, nobody reads it. Call it with
 * the request context of whoever holds the focus marker, before they prepare. It
 * does nothing when the scene has already run, so a helper may call it without
 * knowing whether its caller did.
 */
export async function playTurnScene(request: APIRequestContext, gameID: number) {
	const state = await request.get(`/api/tables/${gameID}/state`);
	expect(state.ok(), `table state: ${await state.text()}`).toBeTruthy();
	const kind = ((await state.json()).row_state as { kind: string }).kind;
	if (kind === 'post_scene_action') return;

	const scene = await request.post(`/api/tables/${gameID}/scenes`, {
		data: {
			situation: 'A quiet moment before the storm.',
			location_custom: 'The Orangery',
			time_elapsed: 'days',
			present_peer_ids: [],
		},
	});
	expect(scene.status(), `turn scene: ${await scene.text()}`).toBe(201);
	const end = await request.post(`/api/tables/${gameID}/end-scene`, { data: { record_line: 'The scene closes.' } });
	expect(end.status(), `end turn scene: ${await end.text()}`).toBe(200);
}
