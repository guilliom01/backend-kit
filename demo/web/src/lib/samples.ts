export type Sample = {
	/** Path under web/static/samples/. */
	readonly path: string;
	/** The type the browser declares for it, not always what its extension suggests. */
	readonly type: string;
	readonly expected: 'accepted' | 'refused';
	/** What the file shows and what happens to it. */
	readonly note: string;
	/** Who took the photo, for the real ones. Every photo is under the Unsplash License. */
	readonly credit?: { readonly author: string; readonly url: string };
};

const unsplash = (author: string, id: string) => ({ author, url: `https://unsplash.com/photos/${id}` });

export const fileSamples: ReadonlyArray<Sample> = [
	{ path: 'files/valid-note.txt', type: 'text/plain', expected: 'accepted', note: 'Plain text has no known signature, so only the whitelist and the 50 KB limit apply.' },
	{ path: 'files/valid-report.pdf', type: 'application/pdf', expected: 'accepted', note: 'A real one-page PDF: its first bytes are %PDF- and it is under the 100 KB limit.' },
	{ path: 'files/valid-puppy.jpg', type: 'image/jpeg', expected: 'accepted', credit: unsplash('André Spieker', '8wTPqxlnKM4'), note: 'A real photo as JPEG (43 KB): the JPEG signature matches and it is under the 150 KB fallback limit.' },
	{ path: 'files/valid-coast.png', type: 'image/png', expected: 'accepted', credit: unsplash('Christian Joudrey', 'mWRR1xj95hg'), note: 'A real photo as a 480 px PNG (87 KB): the PNG signature matches.' },
	{ path: 'files/valid-data.json', type: 'application/json', expected: 'accepted', note: 'JSON is whitelisted with a 50 KB limit.' },
	{ path: 'files/fake-report.pdf', type: 'application/pdf', expected: 'refused', note: 'Text declared as PDF. Server mode stops at the first-bytes check; direct mode uploads it, then confirm finds the wrong magic bytes and deletes it.' },
	{ path: 'files/blocked-setup.exe', type: 'application/x-msdownload', expected: 'refused', note: 'An executable type is not in the whitelist: refused before anything is written or signed.' },
	{ path: 'files/too-big-report.pdf', type: 'application/pdf', expected: 'refused', note: 'A valid PDF of 110 KB, over the 100 KB limit. Server mode cuts the write off while reading; direct mode is refused before signing.' }
];

export const imageSamples: ReadonlyArray<Sample> = [
	{ path: 'images/valid-river.jpg', type: 'image/jpeg', expected: 'accepted', credit: unsplash('Alexey Topolyanskiy', '-oWyJoSqBRM'), note: 'A real 900×600 photo as JPEG (73 KB): becomes thumbnail, sm, md, lg (WebP) plus the original.' },
	{ path: 'images/valid-puppy.png', type: 'image/png', expected: 'accepted', credit: unsplash('André Spieker', '8wTPqxlnKM4'), note: 'A real photo as a 560 px PNG (93 KB), under the 150 KB limit.' },
	{ path: 'images/valid-pug.webp', type: 'image/webp', expected: 'accepted', credit: unsplash('Matthew Wiebe', 'U5rMrSI7Pn4'), note: 'A real photo as a 900 px WebP (48 KB).' },
	{ path: 'images/fake-photo.jpg', type: 'image/jpeg', expected: 'refused', note: 'Text declared as JPEG: the real format is read from the bytes and nothing decodes.' },
	{ path: 'images/blocked-lion.gif', type: 'image/gif', expected: 'refused', credit: unsplash('Samuel Scrimshaw', 'sseiVD2XsOk'), note: 'A real photo saved as GIF, but only JPEG, PNG and WebP are allowed.' },
	{ path: 'images/too-big-forest.jpg', type: 'image/jpeg', expected: 'refused', credit: unsplash('Paul Jarvis', '6J--NXulQCs'), note: 'A valid 1600 px JPEG of 291 KB, over the 150 KB limit. Server mode cuts the read off; direct mode is refused before signing.' }
];

export const sampleName = ({ path }: { readonly path: string }) => path.split('/').pop() ?? path;

/** Fetches the sample and gives it the type the browser would not infer from the extension alone. */
export const loadSample = async ({ sample }: { readonly sample: Sample }) => {
	const res = await fetch(`/samples/${sample.path}`);
	if (!res.ok) throw new Error(`could not load ${sample.path} (HTTP ${res.status})`);
	return new File([await res.blob()], sampleName(sample), { type: sample.type });
};
