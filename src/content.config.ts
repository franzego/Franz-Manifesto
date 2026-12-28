import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { glob } from 'astro/loaders';

const writing = defineCollection({
	loader: glob({ pattern: '**/*.md', base: './src/content/writing' }),
	schema: z.object({
		title: z.string(),
		date: z.coerce.date(),
		thesis: z.string(),
		readingRef: z.string().optional(),
		draft: z.boolean().default(false),
	}),
});

export const collections = { writing };
