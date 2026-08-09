const assert = require('assert');
const fs = require('fs');
const path = require('path');

global.window = global;

const lib = require('../src/tabmigrate.js');
const { TabMigrate, TM_countModel } = lib;
['itab', 'leaftab', 'wetab', 'infinity'].forEach(id => {
  require('../src/formats/' + id + '.js');
});

function countTopLevelType(raw, type) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
  return (data.navConfig || [])
    .flatMap(group => group.children || [])
    .filter(child => child.type === type).length;
}

function assertModelCounts(model, expected) {
  const actual = TM_countModel(model);
  Object.keys(expected).forEach(key => {
    assert.strictEqual(actual[key], expected[key], key);
  });
}

function testMockRoundTrips() {
  const wetabRaw = JSON.stringify({
    data: {
      'store-icon': {
        icons: [{
          name: '主页',
          children: [
            { type: 'site', id: 'w1', name: 'Google', target: 'https://google.com' },
            {
              type: 'folder-icon',
              id: 'wf1',
              name: '社交',
              children: [
                { type: 'site', id: 'w2', name: '微信', target: 'https://weixin.qq.com' },
                { type: 'folder-icon', id: 'wf2', name: '嵌套', children: [] }
              ]
            },
            { type: 'widget', id: 'ww1', name: '天气', config: { city: '北京' } }
          ]
        }]
      }
    }
  });
  const wetabModel = TabMigrate.parse('wetab', wetabRaw);
  assertModelCounts(wetabModel, { scenarios: 1, links: 2, folders: 2, preserved: 1, losses: 1 });
  assert.strictEqual(JSON.parse(TabMigrate.serialize('wetab', wetabModel)).data['store-icon'].icons[0].children.length, 3);

  const infinityRaw = JSON.stringify({
    data: {
      site: {
        sites: [[
          { id: 'f1', type: 'folder', name: 'F', parentId: '0' },
          { id: 'a', type: 'web', name: 'A', target: 'https://a.com', parentId: 'f1' },
          { id: 'b', type: 'web', name: 'B', target: 'https://b.com', parentId: '0' },
          { id: 'app1', type: 'app', name: '内部应用', target: 'internal://app', parentId: '0' }
        ]]
      }
    }
  });
  const infinityModel = TabMigrate.parse('infinity', infinityRaw);
  assertModelCounts(infinityModel, { scenarios: 1, links: 2, folders: 1, preserved: 1, losses: 1 });
  const infinityOut = JSON.parse(TabMigrate.serialize('infinity', infinityModel));
  assert.strictEqual(infinityOut.data.site.sites[0].length, 4);

  const leaftabOut = TabMigrate.serialize('leaftab', wetabModel);
  const leaftabModel = TabMigrate.parse('leaftab', leaftabOut);
  assertModelCounts(leaftabModel, { scenarios: 1, links: 2, folders: 2 });
}

function testPreservationRoundTrip() {
  const itabRaw = JSON.stringify({
    navConfig: [{
      id: 'g1',
      name: '主页',
      icon: 'home',
      children: [
        { id: 'w1', type: 'component', name: '天气', config: { city: '北京' } },
        { id: 'l1', type: 'icon', name: 'GitHub', url: 'https://github.com', src: 'github.svg' }
      ]
    }],
    baseConfig: { lang: 'zh-CN' },
    notes: [],
    todo: [],
    stocks: []
  });

  const first = TabMigrate.convertDetailed('itab', 'leaftab', itabRaw, {
    preserve: true,
    sourceFileName: 'sample.itabdata'
  });
  assert.strictEqual(first.metadata.preserved.length, 2);

  const second = TabMigrate.convertDetailed('leaftab', 'infinity', first.content, {
    preserve: true,
    metadata: first.metadata
  });
  assert.strictEqual(second.metadata.preserved.length, 2);

  const restored = TabMigrate.convertDetailed('infinity', 'itab', second.content, {
    preserve: true,
    metadata: second.metadata
  });
  assert.strictEqual(countTopLevelType(restored.content, 'component'), 1);
  assert.deepStrictEqual(JSON.parse(restored.content).baseConfig, { lang: 'zh-CN' });
}

function testEdgeCases() {
  const infinityUnknown = JSON.stringify({
    data: {
      site: {
        sites: [[
          { id: 'f1', type: 'folder', name: 'F', parentId: '0' },
          { id: 'u1', type: 'widget', name: '嵌套组件', parentId: 'f1' },
          { id: 'a', type: 'web', name: 'A', target: 'https://a.com', parentId: '0' }
        ]]
      }
    }
  });
  const infinityModel = TabMigrate.parse('infinity', infinityUnknown);
  assert.strictEqual(infinityModel.preserved.length, 1);
  const infinityOut = JSON.parse(TabMigrate.serialize('infinity', infinityModel));
  assert.strictEqual(infinityOut.data.site.sites[0].filter(item => item.id === 'u1').length, 1);
  assert.strictEqual(infinityOut.data.site.sites[0].find(item => item.id === 'u1').parentId, 'f1');

  const leafBookmark = {
    type: 'leaftab_engine_bundle',
    version: 1,
    engine: {
      files: {
        'leaftab/v1/packs/scenarios.pack.json': JSON.stringify({
          entities: { s1: { id: 's1', type: 'scenario', name: '主页' } },
          order: { ids: ['s1'] }
        }),
        'leaftab/v1/packs/shortcut-orders.pack.json': JSON.stringify({
          orders: { s1: { ids: [] } }
        }),
        'leaftab/v1/packs/bookmark-folders-00.pack.json': JSON.stringify({
          kind: 'bookmark-folders', entities: { bf1: { id: 'bf1', title: '书签' } }
        }),
        'leaftab/v1/packs/bookmark-items-00.pack.json': JSON.stringify({
          kind: 'bookmark-items', entities: { bi1: { id: 'bi1', title: '站点', url: 'https://example.com' } }
        }),
        'leaftab/v1/packs/bookmark-orders.pack.json': JSON.stringify({
          orders: { __root__: { ids: ['bf1', 'bi1'] } }
        })
      }
    }
  };
  const leafModel = TabMigrate.parse('leaftab', leafBookmark);
  assert.ok(leafModel.preservation.leaftab.bookmarkFiles);
  const leafOut = JSON.parse(TabMigrate.serialize('leaftab', leafModel));
  assert.ok(leafOut.engine.files['leaftab/v1/packs/bookmark-items-00.pack.json']);

  const wetabRaw = JSON.stringify({
    data: { 'store-icon': { icons: [{ name: '主页', children: [] }] } }
  });
  const wetabMeta = TabMigrate.convertDetailed('wetab', 'leaftab', wetabRaw, { preserve: true }).metadata;
  assert.throws(
    () => TabMigrate.convertDetailed('infinity', 'wetab', infinityUnknown, { metadata: wetabMeta }),
    /格式不匹配/
  );
}

function embeddedSource() {
  return JSON.stringify({
    navConfig: [{
      id: 'embedded-group',
      name: 'Embedded',
      icon: 'home',
      children: [
        { id: 'embedded-component', type: 'component', name: 'Weather', config: { city: 'Shanghai' } },
        { id: 'embedded-link', type: 'icon', name: 'Example', url: 'https://example.com', src: 'example.svg' }
      ]
    }],
    baseConfig: { language: 'zh-CN', custom: true },
    notes: [{ id: 'note-1', text: 'keep me' }],
    todo: [{ id: 'todo-1', text: 'keep me too' }],
    stocks: []
  });
}

function embeddedValue(formatId, raw) {
  const data = JSON.parse(raw);
  if (formatId === 'itab') return data.__tabmigrate;
  if (formatId === 'wetab' || formatId === 'infinity') return data.data.__tabmigrate;
  if (formatId === 'leaftab') return data.meta.__tabmigrate;
  return null;
}

function testEmbeddedPreservation() {
  const source = embeddedSource();
  const targets = ['leaftab', 'wetab', 'infinity'];

  targets.forEach(target => {
    const converted = TabMigrate.convertDetailed('itab', target, source, {
      preserve: true,
      sourceFileName: 'embedded.itabdata'
    });
    const embedded = embeddedValue(target, converted.content);
    assert.ok(embedded, target + ' embedded preservation');
    assert.strictEqual(converted.content.includes('.tabmigrate-meta.json'), false);

    const targetModel = TabMigrate.parse(target, converted.content);
    assert.ok(
      targetModel.preserved.some(item => item.sourceType === 'component'),
      target + ' reads embedded preserved item'
    );

    const restored = TabMigrate.convertDetailed(target, 'itab', converted.content);
    assert.strictEqual(countTopLevelType(restored.content, 'component'), 1);
    assert.deepStrictEqual(JSON.parse(restored.content).baseConfig, {
      language: 'zh-CN',
      custom: true
    });
  });

  let currentFormat = 'itab';
  let currentContent = source;
  ['wetab', 'infinity', 'leaftab'].forEach(target => {
    const converted = TabMigrate.convertDetailed(currentFormat, target, currentContent, {
      preserve: true
    });
    currentFormat = target;
    currentContent = converted.content;
  });
  const chained = TabMigrate.convertDetailed(currentFormat, 'itab', currentContent);
  assert.strictEqual(countTopLevelType(chained.content, 'component'), 1);

  const malformedCases = [
    ['itab', JSON.stringify(Object.assign(JSON.parse(source), { __tabmigrate: '{bad' }))],
    ['wetab', JSON.stringify(Object.assign(JSON.parse(TabMigrate.serialize('wetab', TabMigrate.parse('wetab', JSON.stringify({
      data: { 'store-icon': { icons: [{ name: 'Safe', children: [] }] } }
    })))), {
      data: Object.assign(
        JSON.parse(TabMigrate.serialize('wetab', TabMigrate.parse('wetab', JSON.stringify({
          data: { 'store-icon': { icons: [{ name: 'Safe', children: [] }] } }
        })))).data,
        { __tabmigrate: '{bad' }
      )
    }))],
    ['infinity', JSON.stringify({
      data: {
        site: { sites: [[]] },
        __tabmigrate: '{bad'
      }
    })],
    ['leaftab', JSON.stringify(Object.assign(
      JSON.parse(TabMigrate.serialize('leaftab', TabMigrate.parse('leaftab', JSON.stringify({
        type: 'leaftab_engine_bundle',
        version: 1,
        engine: {
          files: {
            'leaftab/v1/packs/scenarios.pack.json': JSON.stringify({
              entities: { s1: { id: 's1', type: 'scenario', name: 'Safe' } },
              order: { ids: ['s1'] }
            }),
            'leaftab/v1/packs/shortcut-orders.pack.json': JSON.stringify({ orders: { s1: { ids: [] } } })
          }
        }
      })))), {
        meta: { __tabmigrate: '{bad' }
      }
    ))]
  ];

  malformedCases.forEach(([formatId, raw]) => {
    assert.doesNotThrow(() => TabMigrate.parse(formatId, raw), formatId + ' ignores malformed embedded data');
  });
}

function testOptionalRealSamples() {
  [
    ['wetab', process.env.TABMIGRATE_WETAB_SAMPLE],
    ['infinity', process.env.TABMIGRATE_INFINITY_SAMPLE]
  ].forEach(([formatId, file]) => {
    if (!file || !fs.existsSync(file)) return;
    const raw = fs.readFileSync(file, 'utf8');
    const model = TabMigrate.parse(formatId, raw);
    const output = TabMigrate.serialize(formatId, model);
    const roundTrip = TabMigrate.parse(formatId, output);
    assert.ok(roundTrip.scenarios.length > 0, formatId + ' real sample');
    console.log('PASS real ' + formatId + ' sample:', path.basename(file));
  });
}

function testGoldenSample() {
  const candidates = [
    'D:\\桌面软件\\浏览器下载\\iTab备份-2026-08-08 08_07.itabdata',
    'D:/桌面软件/浏览器下载/iTab备份-2026-08-08 08_07.itabdata'
  ];
  const sample = candidates.find(file => fs.existsSync(file));
  if (!sample) {
    console.log('SKIP golden iTab sample: file not found');
    return;
  }
  const raw = fs.readFileSync(sample, 'utf8');
  const model = TabMigrate.parse('itab', raw);
  assertModelCounts(model, { scenarios: 6, links: 509, folders: 35 });
  assert.ok(model.preserved.length >= 11);
  console.log('PASS golden iTab sample:', path.basename(sample));
}

testMockRoundTrips();
testPreservationRoundTrip();
testEdgeCases();
testEmbeddedPreservation();
testGoldenSample();
testOptionalRealSamples();
console.log('PASS all TabMigrate smoke tests');
