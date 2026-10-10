/** @type {Record<string,string>} */
export const VIEW_NAMES={auto:'Source default',chart:'Chart',footprint:'Footprint',ladder:'MBP ladder',heatmap:'Persistence heatmap',mbo:'MBO identities'};
export const ANALYSIS_VIEWS=['footprint','ladder','heatmap','mbo'];
export function viewAvailable(view,manifest){return view==='auto'||view==='chart'||Boolean(manifest?.[({footprint:'executionConventions',ladder:'bookConventions',heatmap:'heatmapConventions',mbo:'mboConventions'})[view]]);}
export function visibility(view,manifest){const derived=Boolean(manifest?.executionConventions||manifest?.bookConventions||manifest?.mboConventions);return {chart:view==='chart'||view==='auto'&&!derived,footprint:(view==='auto'||view==='footprint')&&viewAvailable('footprint',manifest),ladder:(view==='auto'||view==='ladder')&&viewAvailable('ladder',manifest),heatmap:(view==='auto'||view==='heatmap')&&viewAvailable('heatmap',manifest),mbo:(view==='auto'||view==='mbo')&&viewAvailable('mbo',manifest)};}
