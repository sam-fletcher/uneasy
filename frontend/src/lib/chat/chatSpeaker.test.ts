import { describe, expect, it } from 'vitest';
import { pickedSpeaker, speakerFor, speakerMemory, startedWords, type Voiced } from './chatSpeaker.js';

const SCENE = 7;
const NEXT = 8;
const PEERS = [11, 12];

const says = (speaker: Voiced['speaker']): Voiced => ({ speaker, voice: 'says' });
const does = (speaker: Voiced['speaker']): Voiced => ({ speaker, voice: 'does' });

describe('who the chat box speaks as, with an empty box', () => {
	it('starts on the first character the player can speak as, with Says', () => {
		expect(speakerFor(null, SCENE, false, PEERS)).toEqual(says(11));
	});

	it('is yourself with no character, outside a scene too', () => {
		expect(speakerFor(null, SCENE, false, [])).toEqual(says('self'));
		expect(speakerFor(null, null, false, [])).toEqual(says('self'));
	});

	it("keeps the player's pick for the rest of the scene, yourself included", () => {
		expect(speakerFor(pickedSpeaker(SCENE, says('self')), SCENE, false, PEERS)).toEqual(says('self'));
		expect(speakerFor(pickedSpeaker(SCENE, does(12)), SCENE, false, PEERS)).toEqual(does(12));
	});

	it('starts the next scene on the first character again, with Says', () => {
		expect(speakerFor(pickedSpeaker(SCENE, says('self')), NEXT, false, PEERS)).toEqual(says(11));
		expect(speakerFor(pickedSpeaker(SCENE, does(12)), NEXT, false, PEERS)).toEqual(says(11));
	});

	it('shows yourself while the peers have not loaded, and then the first of them: nothing was chosen', () => {
		expect(speakerFor(null, SCENE, false, []).speaker).toBe('self');
		expect(speakerFor(null, SCENE, false, [12]).speaker).toBe(12);
	});

	it('gives a pick that has gone to the first left, and keeps the pick for when it is there', () => {
		const memory = pickedSpeaker(SCENE, does(12));
		expect(speakerFor(memory, SCENE, false, [11])).toEqual(does(11));
		expect(speakerFor(memory, SCENE, false, [])).toEqual(does('self'));
		expect(speakerFor(memory, SCENE, false, PEERS)).toEqual(does(12));
	});
});

describe('who the chat box speaks as, with words in it', () => {
	it('stays yourself when a scene starts, or its peers load, under them', () => {
		// Typed outside any scene, then one starts.
		const outside = startedWords(null, null, says('self'));
		expect(speakerFor(outside, SCENE, true, PEERS)).toEqual(says('self'));
		// Typed in the scene before the player had anyone in it.
		const early = startedWords(null, SCENE, says('self'));
		expect(speakerFor(early, SCENE, true, PEERS)).toEqual(says('self'));
		// Words saved with no record of who was speaking (from before this was kept).
		expect(speakerFor(null, SCENE, true, PEERS)).toEqual(says('self'));
	});

	it('come back as their speaker after a reload, once the scene has loaded; yourself until then', () => {
		const memory = startedWords(null, SCENE, does(12));
		expect(speakerFor(memory, null, true, []).speaker).toBe('self');
		expect(speakerFor(memory, SCENE, true, PEERS)).toEqual(does(12));
	});

	it('are yourself in a later scene, and stay so', () => {
		const memory = startedWords(null, SCENE, says(12));
		expect(speakerFor(memory, NEXT, true, PEERS)).toEqual(says('self'));
	});

	it('goes to the first character left when theirs is destroyed, as before', () => {
		expect(speakerFor(startedWords(null, SCENE, says(12)), SCENE, true, [11])).toEqual(says(11));
	});

	it('follows a pick made while they are there', () => {
		expect(speakerFor(pickedSpeaker(SCENE, says(12)), SCENE, true, PEERS)).toEqual(says(12));
	});

	it('leaves the pick standing for the next message', () => {
		// Picked yourself, then words put back that were a peer's.
		const memory = startedWords(pickedSpeaker(SCENE, says('self')), SCENE, says(11));
		expect(speakerFor(memory, SCENE, true, PEERS)).toEqual(says(11));
		expect(speakerFor(memory, SCENE, false, PEERS)).toEqual(says('self'));
	});

	it('keeps the pick when words start before the scene has loaded', () => {
		const memory = startedWords(pickedSpeaker(SCENE, says('self')), null, says('self'));
		// The scene arrives with the words still there, and then they are sent.
		expect(speakerFor(memory, SCENE, true, PEERS)).toEqual(says('self'));
		expect(speakerFor(memory, SCENE, false, PEERS)).toEqual(says('self'));
	});

	it('carries no pick into another scene', () => {
		const memory = startedWords(pickedSpeaker(SCENE, says('self')), NEXT, says(11));
		expect(speakerFor(memory, NEXT, false, PEERS)).toEqual(says(11));
		expect(memory.picked).toBeNull();
	});
});

describe('the saved speaker', () => {
	it('reads back what was kept', () => {
		const memory = startedWords(pickedSpeaker(SCENE, does(12)), SCENE, says('self'));
		expect(speakerMemory(JSON.parse(JSON.stringify(memory)))).toEqual(memory);
	});

	it('turns down anything else', () => {
		for (const data of [null, {}, [], 'x', 4, { sceneID: 'a' }]) expect(speakerMemory(data)).toBeNull();
		expect(speakerMemory({ sceneID: 1, picked: { speaker: 'bob', voice: 'says' }, words: 3 })).toEqual({
			sceneID: 1,
			picked: null,
			words: null,
		});
	});
});
