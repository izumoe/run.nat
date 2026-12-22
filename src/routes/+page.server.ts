import { loadStats } from '#lib/server/stats-load';
import { renderPreText } from '#lib/stats';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
	const { vm, defaultUnit } = await loadStats(url);
	return {
		title: vm.siteTitle,
		text: renderPreText(vm),
		source: vm.source,
		availableSources: vm.availableSources,
		range: vm.range,
		unit: vm.unit,
		metric: vm.metric,
		defaultUnit
	};
};
