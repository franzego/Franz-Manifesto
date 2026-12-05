import { defineConfig } from 'astro/config';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';

const monochromeTheme = {
	name: 'franz-monochrome',
	type: 'light',
	colors: {
		'editor.background': '#f7f7f7',
		'editor.foreground': '#111111',
	},
	tokenColors: [
		{
			scope: ['comment', 'punctuation.definition.comment'],
			settings: {
				foreground: '#7a7a7a',
				fontStyle: 'italic',
			},
		},
		{
			scope: [
				'keyword',
				'storage.type',
				'storage.modifier',
				'keyword.control',
				'keyword.operator.logical',
				'keyword.operator.new',
			],
			settings: {
				foreground: '#000000',
				fontStyle: 'bold',
			},
		},
		{
			scope: ['entity.name.function', 'support.function', 'entity.name.type', 'entity.name.class'],
			settings: {
				foreground: '#111111',
				fontStyle: 'bold',
			},
		},
		{
			scope: ['string', 'constant.numeric', 'constant.language', 'constant.character'],
			settings: {
				foreground: '#3f3f3f',
			},
		},
		{
			scope: ['punctuation', 'meta.brace', 'keyword.operator'],
			settings: {
				foreground: '#555555',
			},
		},
		{
			scope: ['variable', 'variable.parameter', 'support.variable'],
			settings: {
				foreground: '#1a1a1a',
			},
		},
	],
};

export default defineConfig({
	site: process.env.SITE_URL || 'https://franz-manifesto.brimble.app',
	base: '/',
	markdown: {
		remarkPlugins: [remarkMath],
		rehypePlugins: [rehypeKatex],
		shikiConfig: {
			theme: monochromeTheme,
			wrap: false,
		},
	},
});
