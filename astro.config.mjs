import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';

const monochromeLight = {
	name: 'franz-monochrome-light',
	type: 'light',
	colors: {
		'editor.background': '#e8e3d5',
		'editor.foreground': '#161616',
	},
	tokenColors: [
		{
			scope: ['comment', 'punctuation.definition.comment'],
			settings: {
				foreground: '#76726a',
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
				foreground: '#161616',
				fontStyle: 'bold',
			},
		},
		{
			scope: ['entity.name.function', 'support.function', 'entity.name.type', 'entity.name.class'],
			settings: {
				foreground: '#161616',
				fontStyle: 'bold',
			},
		},
		{
			scope: ['string', 'constant.numeric', 'constant.language', 'constant.character'],
			settings: {
				foreground: '#423e38',
			},
		},
		{
			scope: ['punctuation', 'meta.brace', 'keyword.operator'],
			settings: {
				foreground: '#5c5851',
			},
		},
		{
			scope: ['variable', 'variable.parameter', 'support.variable'],
			settings: {
				foreground: '#161616',
			},
		},
	],
};

const monochromeDark = {
	name: 'franz-monochrome-dark',
	type: 'dark',
	colors: {
		'editor.background': '#1a1a19',
		'editor.foreground': '#f3f2ee',
	},
	tokenColors: [
		{
			scope: ['comment', 'punctuation.definition.comment'],
			settings: {
				foreground: '#8f8e89',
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
				foreground: '#ffffff',
				fontStyle: 'bold',
			},
		},
		{
			scope: ['entity.name.function', 'support.function', 'entity.name.type', 'entity.name.class'],
			settings: {
				foreground: '#ffffff',
				fontStyle: 'bold',
			},
		},
		{
			scope: ['string', 'constant.numeric', 'constant.language', 'constant.character'],
			settings: {
				foreground: '#c9c7c0',
			},
		},
		{
			scope: ['punctuation', 'meta.brace', 'keyword.operator'],
			settings: {
				foreground: '#a3a29c',
			},
		},
		{
			scope: ['variable', 'variable.parameter', 'support.variable'],
			settings: {
				foreground: '#f3f2ee',
			},
		},
	],
};

export default defineConfig({
	site: process.env.SITE_URL || 'https://franz-manifesto.brimble.app',
	base: '/',
	markdown: {
		processor: unified({
			remarkPlugins: [remarkMath],
			rehypePlugins: [rehypeKatex],
		}),
		shikiConfig: {
			themes: {
				light: monochromeLight,
				dark: monochromeDark,
			},
			defaultColor: false,
			wrap: false,
		},
	},
});
