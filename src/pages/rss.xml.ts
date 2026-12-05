import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { getCollection } from 'astro:content';
import { withBase } from '../utils/url';

export async function GET(context: APIContext) {
	const posts = (await getCollection('writing', ({ data }) => !data.draft)).sort(
		(a, b) => b.data.date.getTime() - a.data.date.getTime()
	);

	return rss({
		title: 'Franz Manifesto',
		description: 'Ideas, implementations, and the things I read along the way.',
		site: context.site ?? 'https://franz-manifesto.brimble.app',
		items: posts.map((post) => ({
			title: post.data.title,
			pubDate: post.data.date,
			description: post.data.thesis,
			link: withBase(`/writing/${post.id}`),
		})),
	});
}
