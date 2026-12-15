import { validateNoteLayouts } from '../notes/noteLayouts';
import { validateNoteTabs } from '../notes/noteTabs';
import { isDatasetStorageSource, isExternalDatasetSource } from '../notes/datasetStorage';
import { isArtifactReference, validateArtifactNode } from './noteArtifactNodes';
import { z } from 'zod';
import { noteVideoSource } from '@memolab/config';

export const NOTE_BLOCK_ID_TYPES = [
  'paragraph', 'heading', 'blockquote', 'codeBlock', 'listItem', 'taskItem',
  'tableRow', 'tableCell', 'tableHeader', 'image', 'video', 'horizontalRule',
  'table', 'bulletList', 'orderedList', 'taskList', 'callout', 'toggle',
  'datasetCard', 'sqlCell', 'noteFilter', 'pythonCell', 'artifact', 'importedResult', 'dashboardEmbed', 'noteTabs', 'noteTabPanel', 'noteLayout', 'noteLayoutSlot',
] as const;

const nodes=new Set(['doc','paragraph','text','heading','bulletList','orderedList','listItem','taskList','taskItem','blockquote','codeBlock','hardBreak','horizontalRule','image','video','table','tableRow','tableCell','tableHeader','callout','toggle','details','detailsSummary','detailsContent','datasetCard','sqlCell','noteFilter','pythonCell','artifact','importedResult','dashboardEmbed','noteTabs','noteTabPanel','noteLayout','noteLayoutSlot']);
const marks=new Set(['bold','italic','strike','code','underline','highlight','link','noteLink','textStyle']);
const sqlChartTypes=new Set(['table','bar','grouped-bar','stacked-bar','horizontal-bar','line','area','pie','scatter','bubble','histogram','funnel','heatmap']);
const sqlViewModes=new Set(['table','chart','kpi']);
const chartConfigSchema=z.object({
  yFormat:z.string().max(40).nullable().optional(),
  xFormat:z.string().max(40).nullable().optional(),
  xLabel:z.string().max(200).optional(),
  yLabel:z.string().max(200).optional(),
  showGrid:z.boolean().optional(),
  showLegend:z.boolean().optional(),
  legendPosition:z.enum(['top','bottom']).optional(),
  showDataLabels:z.boolean().optional(),
  palette:z.enum(['categorical','ocean','warm','sequential']).optional(),
  sizeColumn:z.string().max(160).nullable().optional(),
  yAxisCol:z.string().max(160).nullable().optional(),
  binCount:z.number().int().min(1).max(200).nullable().optional(),
  aggregation:z.enum(['none','sum','avg','count','count_distinct','min','max']).nullable().optional(),
  xDateGrain:z.enum(['none','day','week','month','quarter','year']).nullable().optional(),
  seriesColumn:z.string().max(160).nullable().optional(),
  sortBy:z.enum(['none','x_asc','metric_desc','metric_asc']).nullable().optional(),
  topN:z.number().int().min(1).max(500).nullable().optional(),
  rowLimit:z.number().int().min(0).max(500).optional(),
  maxSeries:z.number().int().min(1).max(100).nullable().optional(),
}).strict();
const kpiConfigSchema=z.object({
  title:z.string().max(200).nullable().optional(),
  subtitle:z.string().max(300).nullable().optional(),
  valueColumn:z.string().max(160).nullable().optional(),
  valueFormat:z.string().max(40).nullable().optional(),
  valueAggregation:z.enum(['first','last','sum','avg','min','max','count']).nullable().optional(),
  comparisonColumn:z.string().max(160).nullable().optional(),
  comparisonFormat:z.string().max(40).nullable().optional(),
  comparisonLabel:z.string().max(160).nullable().optional(),
  comparisonDelta:z.boolean().nullable().optional(),
  downIsGood:z.boolean().nullable().optional(),
  sparklineColumn:z.string().max(160).nullable().optional(),
  sparklineXAxis:z.string().max(160).nullable().optional(),
  sparklineType:z.enum(['line','area']).nullable().optional(),
}).strict();
const columnFormatSchema=z.object({
  format:z.string().max(40).nullable().optional(),
  contentType:z.enum(['text','bar','colorscale','delta']).nullable().optional(),
  align:z.enum(['left','right','center']).nullable().optional(),
  summary:z.enum(['sum','avg','min','max','count']).nullable().optional(),
  downIsGood:z.boolean().nullable().optional(),
}).strict();
const columnFormatsSchema=z.record(z.string().min(1).max(160),columnFormatSchema);
const safeFontSize=/^\d+(\.\d+)?(px|pt|em|rem|%)$/;
const safeTextColor=/^(#[\da-f]{3,8}|[a-z]+|rgba?\([\d\s.,%]+\))$/i;
const MAX_NOTE_DOCUMENT_BYTES = 2 * 1024 * 1024;
const MAX_NOTE_AUTHORED_BYTES = 256 * 1024;

function stripStoredOutputsForSizeCheck(node: any): any {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(stripStoredOutputsForSizeCheck);
  const copy: Record<string, unknown> = { ...node };
  if (copy.attrs && typeof copy.attrs === 'object' && !Array.isArray(copy.attrs)) {
    if (copy.type === 'pythonCell') {
      const { images: _images, tableOutput: _tableOutput, ...rest } = copy.attrs as Record<string, unknown>;
      copy.attrs = rest;
    } else if (copy.type === 'sqlCell') {
      const { rows: _rows, ...rest } = copy.attrs as Record<string, unknown>;
      copy.attrs = rest;
    } else if (copy.type === 'datasetCard') {
      const { sampleRows: _sampleRows, ...rest } = copy.attrs as Record<string, unknown>;
      copy.attrs = rest;
    }
  }
  if (Array.isArray(copy.content)) {
    copy.content = copy.content.map(stripStoredOutputsForSizeCheck);
  }
  return copy;
}

export function validateNoteDocument(
  value:unknown,
  options?: { requireContainerIds?: boolean; skipContainerPlacement?: boolean },
){
  const requireContainerIds = options?.requireContainerIds ?? true;
  const skipContainerPlacement = options?.skipContainerPlacement ?? false;
  const encoder = new TextEncoder();
  if(encoder.encode(JSON.stringify(value)).length>MAX_NOTE_DOCUMENT_BYTES)throw new Error('Note document exceeds 2 MiB');
  if(encoder.encode(JSON.stringify(stripStoredOutputsForSizeCheck(value))).length>MAX_NOTE_AUTHORED_BYTES)throw new Error('Note document authored content exceeds 256 KiB');
  let count=0;
  const visit=(node:any,depth:number)=>{
    if(++count>2000||depth>30||!node||typeof node!=='object'||!nodes.has(node.type))throw new Error('Invalid or oversized note document');
    if(node.text!==undefined&&typeof node.text!=='string')throw new Error('Invalid note text');
    if(node.attrs!==undefined&&(!node.attrs||typeof node.attrs!=='object'||Array.isArray(node.attrs)))throw new Error('Invalid note attributes');
    if (['artifact','importedResult','dashboardEmbed'].includes(node.type)) validateArtifactNode(node.type, node.attrs);
    if(node.type==='image'){
      const attrs=node.attrs||{};
      if(attrs.caption!==undefined&&attrs.caption!==null&&(typeof attrs.caption!=='string'||attrs.caption.length>1000))throw new Error('Invalid image caption');
      for(const dim of ['width','height'])if(attrs[dim]!==undefined&&attrs[dim]!==null&&(typeof attrs[dim]!=='number'||!Number.isFinite(attrs[dim])||attrs[dim]<=0||attrs[dim]>4000))throw new Error(`Invalid image ${dim}`);
    }
    if(node.type==='callout'){
      const attrs=node.attrs||{};
      for(const key of ['icon','emoji'])if(attrs[key]!==undefined&&attrs[key]!==null&&(typeof attrs[key]!=='string'||attrs[key].length>60))throw new Error(`Invalid callout ${key}`);
    }
    if(node.type==='video'){
      if(!noteVideoSource(node.attrs?.src))throw new Error('Use a supported HTTPS MP4/WebM, YouTube or Vimeo video URL');
      for(const key of ['caption','poster'])if(node.attrs?.[key]!==undefined&&typeof node.attrs[key]!=='string')throw new Error('Invalid video attributes');
      if(node.attrs?.poster&&!/^(https:\/\/|\/api\/notes\/)/.test(node.attrs.poster))throw new Error('Unsafe video poster');
    }
    if (node.type === 'sqlCell' || node.type === 'pythonCell') {
      const run = node.attrs?.run;
      if (run != null && !z.object({
        source: z.string().regex(/^\d+:[a-f0-9]+$/).max(40),
        diagnostic: z.string().max(2000).optional(),
        truncated: z.boolean().optional(),
      }).strict().safeParse(run).success) throw new Error('Invalid note cell result metadata');
    }
    if(node.type==='datasetCard'){
      const attrs=node.attrs||{};
      if(attrs.storageSource!==undefined&&attrs.storageSource!==null&&!isDatasetStorageSource(attrs.storageSource))throw new Error('Invalid datasetCard storageSource');
      if(attrs.externalSource!==undefined&&attrs.externalSource!==null&&!isExternalDatasetSource(attrs.externalSource))throw new Error('Invalid datasetCard externalSource');
      if(attrs.shareExternalSource!==undefined&&typeof attrs.shareExternalSource!=='boolean')throw new Error('Invalid datasetCard shareExternalSource');
      if (attrs.publicDataset != null && !isArtifactReference(attrs.publicDataset)) throw new Error('Invalid datasetCard publicDataset');
      if(attrs.sourceVersion!==undefined&&attrs.sourceVersion!==null&&(typeof attrs.sourceVersion!=='string'||attrs.sourceVersion.length>2100))throw new Error('Invalid datasetCard sourceVersion');
      for(const key of ['datasetId','tableName','fileName','format','createdAt'])if(attrs[key]!==undefined&&attrs[key]!==null&&(typeof attrs[key]!=='string'||attrs[key].length>200))throw new Error('Invalid datasetCard attributes');
      for(const key of ['byteSize','rowCount','columnCount'])if(attrs[key]!==undefined&&attrs[key]!==null&&(typeof attrs[key]!=='number'||!Number.isFinite(attrs[key])||attrs[key]<0))throw new Error('Invalid datasetCard metrics');
      if(attrs.profile!==undefined&&(!Array.isArray(attrs.profile)||attrs.profile.length>200))throw new Error('Invalid datasetCard profile');
      if(attrs.sampleRows!==undefined&&(!Array.isArray(attrs.sampleRows)||attrs.sampleRows.length>50))throw new Error('Invalid datasetCard sampleRows');
    }
    if(node.type==='sqlCell'){
      const attrs=node.attrs||{};
      if(attrs.sourceKind!==undefined&&attrs.sourceKind!==null&&!['local-duckdb','connection','data-project-view','data-project','note-query'].includes(attrs.sourceKind))throw new Error('Invalid SQL cell sourceKind');
      if(attrs.chartType!==undefined&&attrs.chartType!==null&&!sqlChartTypes.has(attrs.chartType))throw new Error('Invalid SQL cell chartType');
      if(attrs.viewMode!==undefined&&attrs.viewMode!==null&&!sqlViewModes.has(attrs.viewMode))throw new Error('Invalid SQL cell viewMode');
      if(attrs.layoutWidth!==undefined&&attrs.layoutWidth!==null&&!['full','1/2','1/3'].includes(attrs.layoutWidth))throw new Error('Invalid SQL cell layoutWidth');
      if(attrs.hideOnPublish!==undefined&&typeof attrs.hideOnPublish!=='boolean')throw new Error('Invalid SQL cell hideOnPublish');
      if(attrs.autoRun!==undefined&&typeof attrs.autoRun!=='boolean')throw new Error('Invalid SQL cell autoRun');
      for(const key of ['sql','connectionId','connectionName','chartType','xAxis','chartTitle','viewMode','sourceKind','queryName','sourceQueryName','projectId','projectName','viewId','viewName','refreshedAt','refreshError','layoutWidth'])if(attrs[key]!==undefined&&attrs[key]!==null&&typeof attrs[key]!=='string')throw new Error('Invalid SQL cell attributes');
      if(attrs.viewRevision!==undefined&&attrs.viewRevision!==null&&(!Number.isInteger(attrs.viewRevision)||attrs.viewRevision<0))throw new Error('Invalid SQL cell revision');
      for(const key of ['columns','rows','yAxes','resultSchema'])if(attrs[key]!==undefined&&attrs[key]!==null&&(!Array.isArray(attrs[key])||attrs[key].length>1000))throw new Error('Invalid SQL cell data');
      if(attrs.filterColumns!==undefined&&(!Array.isArray(attrs.filterColumns)||attrs.filterColumns.length>50||attrs.filterColumns.some((c:unknown)=>typeof c!=='string')))throw new Error('Invalid SQL cell filterColumns');
      if(attrs.showSearch!==undefined&&typeof attrs.showSearch!=='boolean')throw new Error('Invalid SQL cell showSearch');
      if(attrs.chartConfig!==undefined&&attrs.chartConfig!==null&&!chartConfigSchema.safeParse(attrs.chartConfig).success)throw new Error('Invalid SQL cell chartConfig');
      if(attrs.kpiConfig!==undefined&&attrs.kpiConfig!==null&&!kpiConfigSchema.safeParse(attrs.kpiConfig).success)throw new Error('Invalid SQL cell kpiConfig');
      if(attrs.columnFormats!==undefined&&attrs.columnFormats!==null&&!columnFormatsSchema.safeParse(attrs.columnFormats).success)throw new Error('Invalid SQL cell columnFormats');
    }
    if(node.type==='noteFilter'){
      const attrs=node.attrs||{};
      if(attrs.controlType!==undefined&&!['dropdown','button-group','date-range','slider'].includes(attrs.controlType))throw new Error('Invalid noteFilter controlType');
      if(attrs.layoutWidth!==undefined&&attrs.layoutWidth!==null&&!['full','1/2','1/3'].includes(attrs.layoutWidth))throw new Error('Invalid noteFilter layoutWidth');
      for(const key of ['filterName','label','sourceQueryName','column','layoutWidth'])if(attrs[key]!==undefined&&attrs[key]!==null&&(typeof attrs[key]!=='string'||attrs[key].length>160))throw new Error('Invalid noteFilter attributes');
      for(const key of ['multiSelect','urlSync'])if(attrs[key]!==undefined&&typeof attrs[key]!=='boolean')throw new Error('Invalid noteFilter boolean attributes');
      if(attrs.cachedOptions!==undefined&&attrs.cachedOptions!==null){
        if(!Array.isArray(attrs.cachedOptions)||attrs.cachedOptions.length>500||attrs.cachedOptions.some((item:unknown)=>typeof item!=='string'||item.length>200))throw new Error('Invalid noteFilter cachedOptions');
      }
      if(attrs.defaultValue!==undefined&&attrs.defaultValue!==null){
        const dv=attrs.defaultValue;
        const isScalar=typeof dv==='string'||(typeof dv==='number'&&Number.isFinite(dv))||typeof dv==='boolean';
        const isStringArray=Array.isArray(dv)&&dv.length<=100&&dv.every((item:unknown)=>typeof item==='string'&&item.length<=200);
        const isRangeObj=Boolean(dv&&typeof dv==='object'&&!Array.isArray(dv)&&Object.keys(dv).every(k=>k==='min'||k==='max')&&(['min','max'] as const).every(k=>dv[k]===undefined||dv[k]===null||typeof dv[k]==='string'||(typeof dv[k]==='number'&&Number.isFinite(dv[k]))));
        if(!isScalar&&!isStringArray&&!isRangeObj)throw new Error('Invalid noteFilter defaultValue');
      }
    }
    if(node.type==='pythonCell'){
      const attrs=node.attrs||{};
      for(const key of ['code','stdout','stderr'])if(attrs[key]!==undefined&&typeof attrs[key]!=='string')throw new Error('Invalid Python cell attributes');
      if(attrs.title!==undefined&&(typeof attrs.title!=='string'||attrs.title.length>160))throw new Error('Invalid Python cell title');
      if(attrs.isCodeCollapsed!==undefined&&typeof attrs.isCodeCollapsed!=='boolean')throw new Error('Invalid Python cell collapse flag');
      if(attrs.executionCount!==undefined&&attrs.executionCount!==null&&(!Number.isInteger(attrs.executionCount)||attrs.executionCount<0))throw new Error('Invalid Python execution count');
      if(attrs.packages!==undefined&&attrs.packages!==null&&(!Array.isArray(attrs.packages)||attrs.packages.length>50||attrs.packages.some((v:unknown)=>typeof v!=='string')))throw new Error('Invalid Python cell packages');
      if(attrs.exportedTables!==undefined&&attrs.exportedTables!==null&&(!Array.isArray(attrs.exportedTables)||attrs.exportedTables.length>50||attrs.exportedTables.some((v:unknown)=>typeof v!=='string'&&(!v||typeof v!=='object'||typeof (v as any).name!=='string'))))throw new Error('Invalid Python cell exportedTables');
      if(attrs.tableOutput!==undefined&&attrs.tableOutput!==null){
        const to=attrs.tableOutput;
        if(typeof to!=='object'||Array.isArray(to)||!Array.isArray(to.columns)||!Array.isArray(to.rows)||to.rows.length>1000||typeof to.rowCount!=='number')throw new Error('Invalid Python cell tableOutput');
      }
      if (attrs.savedArtifacts !== undefined && (!Array.isArray(attrs.savedArtifacts) || attrs.savedArtifacts.length > 5 || !attrs.savedArtifacts.every(isArtifactReference))) throw new Error('Invalid saved Python artifacts');
      if(attrs.images!==undefined&&(!Array.isArray(attrs.images)||attrs.images.length>20||attrs.images.some((src:unknown)=>typeof src!=='string'||!(/^(https?:\/\/|\/[^/])/i.test(src)||/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=\r\n]+$/i.test(src)))))throw new Error('Invalid Python cell images');
    }
    for(const item of [node,...node.marks||[]]){
      if(item!==node&&!marks.has(item.type))throw new Error('Unsupported note mark');
      if(item!==node&&item.type==='textStyle'&&item.attrs){
        if(item.attrs.fontFamily!==undefined&&item.attrs.fontFamily!==null&&(typeof item.attrs.fontFamily!=='string'||item.attrs.fontFamily.length>120))throw new Error('Invalid textStyle fontFamily');
        if(item.attrs.fontSize!==undefined&&item.attrs.fontSize!==null&&(typeof item.attrs.fontSize!=='string'||!safeFontSize.test(item.attrs.fontSize)))throw new Error('Invalid textStyle fontSize');
        if(item.attrs.color!==undefined&&item.attrs.color!==null&&(typeof item.attrs.color!=='string'||!safeTextColor.test(item.attrs.color)))throw new Error('Invalid textStyle color');
      }
      for(const key of ['href','src']){const url=item.attrs?.[key];if(url!==undefined&&(typeof url!=='string'||!(/^(https?:\/\/|\/[^/]|#|mailto:)/i.test(url)||key==='src'&&/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(url))))throw new Error('Unsafe note URL');}
    }
    if(node.content!==undefined){if(!Array.isArray(node.content))throw new Error('Invalid note children');for(const child of node.content)visit(child,depth+1);}
  };
  if((value as any)?.type!=='doc')throw new Error('Provide a TipTap document');
  visit(value,0);
  if (!skipContainerPlacement) {
    validateNoteTabs(value, false, { requireContainerIds });
    validateNoteLayouts(value, false, { requireContainerIds });
  }
  return value;
}

// Keep the provider schema small while validating the full rich document locally.
export const noteDocumentSchema = z.object({
  type: z.literal('doc'),
  content: z.array(z.json()).max(2000),
}).passthrough().superRefine((document, ctx) => {
  try { validateNoteDocument(document, { requireContainerIds: false }); }
  catch (error) { ctx.addIssue({ code: 'custom', message: error instanceof Error ? error.message : 'Invalid note document' }); }
}).describe('A rich TipTap document object with headings, paragraphs, lists, tasks, quotes, code, tables, images, horizontalRule dividers, callouts, toggles, layouts, tabs, SQL/Python cells and text marks. Read read_workspace(action: "read_guide") for exact node examples. Preserve existing block IDs. Pass an object, not a JSON string.');
