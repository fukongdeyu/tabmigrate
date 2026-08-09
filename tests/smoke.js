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
testGoldenSample();
console.log('PASS all TabMigrate smoke tests');
