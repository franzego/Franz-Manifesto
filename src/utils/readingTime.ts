export function estimateReadingTime(markdownBody: string | undefined): string {
	if (!markdownBody) return '1 min read';
	const text = markdownBody
		.replace(/```[\s\S]*?```/g, ' ')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\$\$[\s\S]*?\$\$/g, ' ')
		.trim();
	const words = text ? text.split(/\s+/).length : 0;
	const mins = Math.max(1, Math.round(words / 220));
	return `${mins} min read`;
}

export function formatShortDate(date: Date): string {
	return date.toLocaleDateString('en-US', {
		month: 'short',
		day: 'numeric',
		year: 'numeric',
		timeZone: 'UTC',
	});
}
