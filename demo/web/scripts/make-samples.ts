// Regenerates the synthetic samples (text, PDF, fakes) in web/static/samples/: `bun scripts/make-samples.ts`.
// The photos are real and are NOT generated here: see web/static/samples/CREDITS.md.

const out = new URL('../static/samples/', import.meta.url);
const write = (path: string, data: Uint8Array | string) => Bun.write(new URL(path, out), data);
const text = (value: string) => new TextEncoder().encode(value);

/** A one-page PDF with correct offsets. `pad` adds comment lines to reach a size. */
const pdf = ({ title, pad = 0 }: { title: string; pad?: number }) => {
	const content = `BT /F1 18 Tf 40 100 Td (${title}) Tj ET`;
	const objects = [
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 160] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
		`<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
	];
	let body = '%PDF-1.4\n';
	const offsets = objects.map((object, i) => {
		const offset = body.length;
		body += `${i + 1} 0 obj\n${object}\nendobj\n`;
		return offset;
	});
	if (pad > 0) body += `% ${'x'.repeat(pad)}\n`;
	const xref = body.length;
	body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
	body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return text(body);
};

await Promise.all([
	write('files/valid-note.txt', 'Hello from the sample files.\nA plain text file: no signature to check, only the whitelist and the limit.\n'),
	write('files/valid-report.pdf', pdf({ title: 'Sample report' })),
	write('files/valid-data.json', JSON.stringify({ sample: true, items: [1, 2, 3] }, null, 2) + '\n'),
	write('files/fake-report.pdf', 'This is plain text pretending to be a PDF.\n'),
	write('files/blocked-setup.exe', Uint8Array.from([0x4d, 0x5a, ...text('This is not a real program: only its first bytes look like one.')])),
	write('files/too-big-report.pdf', pdf({ title: 'Too big', pad: 110 * 1024 })),
	write('images/fake-photo.jpg', 'This is not an image. It is a text file renamed to .jpg.\nThe API reads the real format from the bytes, so it is refused.\n'),
]);
console.log('samples written to web/static/samples/');
