// Synthetic UI integration/preview. No Obsidian application or vault is opened.
// Run with CHROMIUM_EXECUTABLE and PLAYWRIGHT_MODULE pointing at a local
// test browser and playwright-core's index.mjs. Optional OUTGOING_SCREENSHOT
// writes a screenshot of the real panel's synthetic fixture.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";

if (!process.env.CHROMIUM_EXECUTABLE || !process.env.PLAYWRIGHT_MODULE) {
	throw new Error("Set CHROMIUM_EXECUTABLE and PLAYWRIGHT_MODULE to run the isolated browser fixture.");
}

const mockObsidian = `
export class Component {
	constructor(){ this.children=new Set(); this.cleanups=[]; this.loaded=false; }
	addChild(child){this.children.add(child);if(this.loaded)child.load();return child;}
	removeChild(child){child.unload();this.children.delete(child);}
	registerDomEvent(el,name,fn){el.addEventListener(name,fn);this.cleanups.push(()=>el.removeEventListener(name,fn));}
	load(){if(this.loaded)return;this.loaded=true;this.onload?.();for(const child of this.children)child.load();}
	unload(){if(!this.loaded)return;this.loaded=false;this.onunload?.();for(const child of this.children)child.unload();for(const fn of this.cleanups)fn();this.cleanups=[];}
}
export const Keymap={isModEvent:event=>event.ctrlKey||event.metaKey};
export const MarkdownRenderer={render(){throw Error("Fixture must not read excerpt text");}};
export class Menu {}
export class MarkdownView {}
export const moment=()=>{throw Error("Fixture should not call moment")};
export const editorInfoField=undefined;
export const getLinkpath=link=>link.split("#")[0];
export function setIcon(el, name){el.textContent=name==="chevron-right"?"›":name==="chevron-down"?"⌄":"↕";}
`;

const { outputFiles } = await build({
	stdin: {
		contents: 'import {BacklinksPanel} from "./src/panel.ts"; import {DEFAULT_SETTINGS} from "./src/settings.ts"; window.fixture={BacklinksPanel,DEFAULT_SETTINGS};',
		resolveDir: process.cwd(),
	},
	format: "iife",
	bundle: true,
	write: false,
	platform: "browser",
	plugins: [{
		name: "synthetic-obsidian-host",
		setup(builder) {
			builder.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "fixture" }));
			builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ contents: mockObsidian }));
		},
	}],
});

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
const browser = await chromium.launch({
	executablePath: process.env.CHROMIUM_EXECUTABLE,
	headless: true,
	args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
try {
	const page = await browser.newPage({ viewport: { width: 1200, height: 850 }, deviceScaleFactor: 1 });
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.setContent(`<!DOCTYPE html><meta charset="utf-8"><style>
	:root {--font-interface:system-ui,sans-serif;--font-monospace:monospace;
	--background-primary:#242629;--background-secondary:#1c1e21;--background-modifier-border:#3a3d42;
	--background-modifier-box-shadow:#0005;--background-modifier-hover:#2d3035;
	--text-normal:#e6e7e9;--text-muted:#aeb1b6;--text-faint:#858992;--text-accent:#b7a0ff;
	--radius-m:8px;--radius-xl:20px;--font-ui-smaller:12px;--font-ui-small:13px;
	--line-height-tight:1.25;--shadow-s:0 2px 4px #0003;--cursor:pointer;--cursor-link:pointer}
	*{box-sizing:border-box} body{margin:0;background:#16181b;color:var(--text-normal);font:15px system-ui}
	.shell{display:grid;grid-template-columns:minmax(0,1fr) 320px;height:100vh}
	.note{padding:30px 58px;background:var(--background-primary);overflow:auto}
	.sidebar{padding:20px 18px;background:var(--background-secondary);border-left:1px solid var(--background-modifier-border);overflow:auto}
	.sidebar-label{font-size:12px;color:var(--text-muted);margin-bottom:18px}
	.eyebrow{font-size:12px;color:var(--text-faint);letter-spacing:.03em}
	h1{margin-top:26px;font-size:28px} p{line-height:1.7;color:#c9cbd0}
	.demo-link{color:var(--text-accent)} .full-demo-panel{padding-left:20px;padding-right:20px;border-radius:8px;}
	[hidden]{display:none!important} a:focus-visible{outline:2px solid var(--text-accent);outline-offset:2px}
	</style><main class="shell"><article class="note"><div class="eyebrow">Knowledge base / Projects / Project atlas</div><h1>Project atlas</h1>
	<p>Current planning index. Review <span class="demo-link">Research plan</span>, the <span class="demo-link">Design notes</span> and <span class="demo-link">Meeting log</span>.</p>
	<p>See <span class="demo-link">Design notes → Overview</span> for context. The related references from this note also belong in the footer.</p>
	<div id="footer" class="better-backlinks"></div></article><aside class="sidebar better-backlinks-sidebar"><div class="sidebar-label">Better Backlinks · Project atlas</div><div id="side"></div></aside></main>`);
	await page.addStyleTag({ content: await readFile("styles.css", "utf8") });
	await page.addStyleTag({ content: ".note .better-backlinks-panel{padding-inline:20px;border-radius:8px}" });
	await page.addScriptTag({ content: outputFiles[0].text });

	const initial = await page.evaluate(() => {
		const proto = HTMLElement.prototype;
		const make = (parent, tag, opts = {}) => {
			const el = parent.ownerDocument.createElement(tag);
			if (typeof opts === "string") el.className = opts;
			else {
				if (opts.cls) el.className = Array.isArray(opts.cls) ? opts.cls.join(" ") : opts.cls;
				if (opts.text !== undefined) el.textContent = opts.text;
				for (const [name, value] of Object.entries(opts.attr ?? {})) el.setAttribute(name, value);
			}
			parent.appendChild(el);
			return el;
		};
		proto.createEl = function(tag, opts) { return make(this, tag, opts); };
		proto.createDiv = function(opts) { return make(this, "div", opts); };
		proto.createSpan = function(opts) { return make(this, "span", opts); };
		proto.setText = function(text) { this.textContent = String(text); };
		proto.setAttr = function(name, value) { this.setAttribute(name, value); };
		proto.setAttrs = function(attrs) { for (const [name, value] of Object.entries(attrs)) this.setAttribute(name, value); };
		proto.getAttr = function(name) { return this.getAttribute(name); };
		proto.empty = function() { this.replaceChildren(); };
		proto.appendText = function(text) { this.append(document.createTextNode(text)); };
		proto.toggle = function(show) { this.hidden = !show; };
		proto.hide = function() { this.hidden = true; };
		proto.show = function() { this.hidden = false; };
		proto.addClass = function(cls) { this.classList.add(cls); };
		proto.toggleClass = function(cls, value) { this.classList.toggle(cls, value); };
		window.createDiv = (opts = {}) => {
			const parent = document.createElement("div"); return make(parent, "div", opts);
		};
		const { BacklinksPanel, DEFAULT_SETTINGS } = window.fixture;
		const now = Date.now();
		const file = (path, age = 0) => ({ path, basename: path.split("/").at(-1).replace(/\.md$/, ""), extension: "md",
			stat: { mtime: now-age, ctime: now-age*2 } });
		const source = file("Projects/Project atlas.md");
		const alternate = file("Projects/Alternate.md");
		const incoming = file("Research/Project proposal.md", 7200000);
		const design = file("Projects/Design notes.md", 3600000);
		const research = file("Research/Research plan.md", 86400000);
		const meeting = file("Logs/Meeting log.md", 180000);
		const checklist = file("Projects/Release checklist.md", 172800000);
		const other = file("Projects/Other.md", 36000000);
		const files = new Map([source, alternate, incoming, design, research, meeting, checklist, other].map(f => [f.path, f]));
		const pos = { start: { line: 1,offset:0,col:0 },end:{line:1,offset:10,col:10} };
		const ref = link => ({ link, original:link, displayText:link, position:pos });
		const mainCache = {
			links:[ref("Design notes"),ref("Design notes#Overview"),ref("Research plan"),ref("Meeting log")],
			frontmatterLinks:[{link:"Release checklist",original:"Release checklist",key:"related"}],
		};
		const caches = new Map([[source.path, mainCache], [incoming.path,{links:[ref("Project atlas")]}], [alternate.path,{links:[ref("Other")]}]]);
		const nav=[], hovers=[], shown=[];
		let reads=0, scans=0;
		const app={
			metadataCache:{
				resolvedLinks:{[incoming.path]:{[source.path]:1}},
				getFileCache:f=>caches.get(f.path)??null,
				getFirstLinkpathDest:link=>[...files.values()].find(f=>f.basename===link||f.path===link)??null,
			},
			vault:{
				getFileByPath:path=>files.get(path)??null,
				getMarkdownFiles(){scans++;throw Error("Unexpected vault scan");},
				cachedRead(){reads++;throw Error("Unexpected read");},
			},
			workspace:{
				getLeaf:newTab=>({openFile:async f=>{nav.push({path:f.path,newTab});}}),
				trigger:(event,args)=>hovers.push({event,linktext:args.linktext,sourcePath:args.sourcePath}),
			},
		};
		const plugin={
			app, settings:{...DEFAULT_SETTINGS,includeTitleMatches:false,showUnlinkedMentions:false,expandUpTo:0},
			order:"name-asc", exclusions:()=>({folders:[],notes:[]}), periodFor:()=>null,
			getSort(){return this.order;}, getCollapsed:()=>undefined,
		};
		const makePanel = id => {
			const panel = new BacklinksPanel(plugin,{isLive:()=>true,onRender:value=>shown.push({id,value})});
			document.querySelector("#"+id).append(panel.el); panel.load(); return panel;
		};
		const footer=makePanel("footer"), side=makePanel("side");
		footer.setTarget(source);footer.refresh();side.setTarget(source);side.refresh();
		const group = panel => panel.el.querySelector(".better-backlinks-outgoing");
		const titles = panel => [...group(panel).querySelectorAll("a")].map(a=>a.textContent);
		let checks = 0;
		const assertEq = (value,want,label) => {checks++;if(JSON.stringify(value)!==JSON.stringify(want))throw Error(label+": "+JSON.stringify({value,want}));};
		assertEq(group(footer).hidden,true,"off by default");
		plugin.settings.showOutgoingLinks=true;footer.rerender();side.rerender();
		const wanted=["Design notes","Meeting log","Release checklist","Research plan"];
		assertEq(titles(footer),wanted,"footer destinations");
		assertEq(titles(side),wanted,"sidebar destinations");
		assertEq(group(footer).querySelector(".better-backlinks-count").textContent,"4 notes","unique count");
		const designAnchor=group(footer).querySelector("a");
		assertEq(designAnchor.closest(".better-backlinks-card").querySelector(".better-backlinks-card-meta").textContent.startsWith("2 links"),true,"duplicate count");
		designAnchor.focus();footer.refresh();
		assertEq(group(footer).querySelector("a")===designAnchor && document.activeElement===designAnchor,true,"focus survives cache refresh");
		designAnchor.dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true}));
		designAnchor.dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true,ctrlKey:true}));
		designAnchor.dispatchEvent(new MouseEvent("auxclick",{bubbles:true,cancelable:true,button:1}));
		designAnchor.dispatchEvent(new MouseEvent("mouseover",{bubbles:true}));
		assertEq(nav,[{path:design.path,newTab:false},{path:design.path,newTab:true},{path:design.path,newTab:true}],"click, modifier and middle navigation");
		assertEq(hovers[0],{event:"hover-link",linktext:design.path,sourcePath:source.path},"preview direction");
		plugin.order="modified-desc";footer.resort();
		assertEq(titles(footer),["Meeting log","Design notes","Research plan","Release checklist"],"existing sort");
		designAnchor.focus();
		design.stat.mtime=now;footer.refresh();
		assertEq(titles(footer)[0],"Design notes","metadata reorder");
		assertEq(document.activeElement===designAnchor,true,"metadata reorder retains focus");
		const sideAnchor=group(side).querySelector("a");sideAnchor.focus();footer.refresh();
		assertEq(document.activeElement===sideAnchor,true,"no focus stealing from peer");
		designAnchor.focus();mainCache.links.splice(0,2);footer.refresh();
		assertEq(document.activeElement===designAnchor,false,"removed destination does not regain focus");
		mainCache.links.unshift(ref("Design notes"),ref("Design notes#Overview"));footer.refresh();
		const restored=group(footer).querySelector("a");restored.focus();plugin.settings.showOutgoingLinks=false;footer.rerender();
		assertEq(group(footer).hidden,true,"hidden outgoing group");
		assertEq(restored.getClientRects().length,0,"hidden anchor not focusable");
		plugin.settings.showOutgoingLinks=true;footer.rerender();
		design.stat.mtime=now-3600000;
		plugin.order="name-asc";footer.resort();
		plugin.settings.includePropertyLinks=false;footer.rerender();
		assertEq(titles(footer),["Design notes","Meeting log","Research plan"],"property toggle");
		plugin.settings.includePropertyLinks=true;footer.rerender();
		plugin.settings.combineGroups=true;footer.rerender();
		assertEq(titles(footer),wanted,"combined incoming remains separate");
		assertEq(footer.el.querySelectorAll(".better-backlinks-outgoing .better-backlinks-card-body").length,0,"no target or fake backlink excerpts");
		footer.setTarget(alternate);footer.refresh();
		assertEq(titles(footer),["Other"],"outgoing-only note displays");
		assertEq(shown.filter(x=>x.id==="footer").at(-1).value,true,"outgoing-only host visible");
		assertEq(titles(side),wanted,"independent sidebar note");
		const stale=group(footer).querySelector("a");
		files.delete(other.path);
		const before=nav.length;
		stale.dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true}));
		assertEq(nav.length,before,"deleted stale anchor cannot navigate");
		footer.refresh();
		assertEq(shown.filter(x=>x.id==="footer").at(-1).value,false,"nothing to show");
		assertEq(group(footer).hidden,true,"empty group hidden");
		files.set(other.path,other);
		plugin.settings.combineGroups=false;
		footer.setTarget(source);footer.refresh();
		mainCache.links.push(ref("Other"));footer.refresh();
		assertEq(titles(footer),["Design notes","Meeting log","Other","Release checklist","Research plan"],"metadata change");
		mainCache.links.pop();footer.refresh();
		assertEq(titles(footer),wanted,"metadata removal");
		assertEq([reads,scans],[0,0],"no vault scan or text IO");
		window.outgoingDemo={ footer,side,nav,hovers,group,source,titles };
		return { checks, destinationCount:wanted.length };
	});
	assert.ok(initial.checks >= 17);
	assert.equal(initial.destinationCount, 4);
	await page.locator("#footer .better-backlinks-outgoing a").first().focus();
	const count = await page.evaluate(() => window.outgoingDemo.nav.length);
	await page.keyboard.press("Enter");
	assert.equal(await page.evaluate(() => window.outgoingDemo.nav.length), count + 1, "keyboard Enter opens note");
	assert.deepEqual(errors, []);
	await page.evaluate(() => document.activeElement?.blur());
	if (process.env.OUTGOING_SCREENSHOT) await page.screenshot({ path: process.env.OUTGOING_SCREENSHOT });
	console.log("Outgoing panel: "+(initial.checks+3)+" mock Obsidian / real Chromium integration assertions passed (including keyboard navigation).");
} finally {
	await browser.close();
}
