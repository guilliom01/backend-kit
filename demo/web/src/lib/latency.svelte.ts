/** DEMO ONLY: slows every step so you can watch it. A real app would have nothing like this. */
export const latencyOptions = [
	{ ms: 0, label: 'Off' },
	{ ms: 300, label: '300 ms' },
	{ ms: 1000, label: '1 s' },
	{ ms: 2000, label: '2 s' }
] as const;

const key = 'demo-latency-ms';

const stored = () => {
	try {
		const ms = Number(localStorage.getItem(key));
		return latencyOptions.some((option) => option.ms === ms) && localStorage.getItem(key) !== null ? ms : undefined;
	} catch {
		return undefined;
	}
};

class Latency {
	/** Defaults to 1 s so the first upload already shows its steps one by one. */
	ms = $state(stored() ?? 1000);

	set = (ms: number) => {
		this.ms = ms;
		try {
			localStorage.setItem(key, String(ms));
		} catch {
			// Private mode or blocked storage: the choice just lasts until the page is closed.
		}
	};
}

export const latency = new Latency();
