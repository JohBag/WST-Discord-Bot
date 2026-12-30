import type { Client } from 'discord.js';
import log from '../../core/log.js';
import { addMissingEntries } from './calendar.js';
import { catchUpInterest } from './interest.js';
import { postEvent, updatePost } from './post-updates.js';
import { clearStaleReminders, sendReminders } from './reminders.js';
import { postDueWeeks } from './series.js';
import { loadEvents, saveEvents } from './store.js';
import type { EventStore, RaidEvent } from './store.js';

// What happens by the clock: closing at the start, reminders and weekly posts

export function closeStarted(store: EventStore, now = Date.now()): RaidEvent[] {
	const closed: RaidEvent[] = [];
	for (const event of Object.values(store)) {
		if (!event.cancelled && !event.autoClosed && event.start <= now) {
			event.autoClosed = true;
			if (!event.closed) {
				event.closed = true;
				event.closedBy = 'start';
				closed.push(event);
			}
		}
	}
	return closed;
}

// How long startup waits for the icons before drawing posts without the missing ones. Usually they
// are found in a second; only the first upload of each, one by one, takes longer
const iconWait = 60 * 1000;

// Starts once the icons are ready (or after iconWait), so posts aren't drawn without them. If they
// took longer, recent posts are drawn again when they're done
export function startEventTimer(client: Client, iconsReady: Promise<void>): void {
	let synced = false;
	void iconsReady.then(() => {
		synced = true;
	});
	void Promise.race([iconsReady, new Promise(resolve => setTimeout(resolve, iconWait))]).then(() => {
		if (!synced) {
			log.warn('Icons still uploading, drawing posts without the missing ones until they are done');
			void iconsReady.then(() => redrawRecent(client));
		}
		runEventTimer(client);
	});
}

function runEventTimer(client: Client): void {
	// A tick still waiting on Discord makes the next one skip rather than run alongside it
	let running = false;
	const tick = async () => {
		if (running) {
			return;
		}
		running = true;
		try {
			const store = loadEvents();
			const closed = closeStarted(store);
			if (closed.length > 0) {
				saveEvents(store);
				for (const event of closed) {
					log(`Sign-ups closed for ${event.title} at its start`);
					await updatePost(client, event.id);
				}
			}
			await clearStaleReminders(client);
			await sendReminders(client);
			await postDueWeeks(client, async (c, event) => (await postEvent(c, event)).url);
		} catch (error) {
			log.error(`Event timer failed: ${error}`);
		} finally {
			running = false;
		}
	};
	void tick();
	setInterval(tick, 60 * 1000);
	void redrawRecent(client).then(() => addMissingEntries(client)).then(() => catchUpInterest(client));
}

// After a restart, posts from the last week and ahead are drawn again, so a change to how posts look
// or which buttons they have reaches the ones already up
async function redrawRecent(client: Client): Promise<void> {
	try {
		const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
		for (const event of Object.values(loadEvents())) {
			if (event.start > weekAgo) {
				await updatePost(client, event.id);
			}
		}
	} catch (error) {
		log.error(`Redrawing event posts failed: ${error}`);
	}
}
