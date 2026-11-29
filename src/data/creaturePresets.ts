// 內建物種／職業／怪物配方表：每一筆都是「角色組合器」的配方，執行期才組成 SVG（不佔 catalog JSON 體積）。
// id 命名慣例：ani_ 動物、hero_ 人物職業、mon_ 怪物與幻想生物。names 的第一個是顯示名稱，其餘是孩子常用說法。
import { registerPresetLookup, type CharacterRecipe } from '../services/characterComposer';

export interface CreaturePreset {
  id: string;
  cat: 'animals' | 'heroes' | 'monsters';
  /** 細分類：land / sea / bird / bug / fantasy / job / monster */
  group: string;
  names: string[];
  r: CharacterRecipe;
}

const A = (id: string, group: string, names: string, r: CharacterRecipe): CreaturePreset => ({
  id: `ani_${id}`,
  cat: 'animals',
  group,
  names: names.split(' '),
  r,
});
const H = (id: string, names: string, r: CharacterRecipe): CreaturePreset => ({
  id: `hero_${id}`,
  cat: 'heroes',
  group: 'job',
  names: names.split(' '),
  r: { body: 'human', ...r },
});
const M = (id: string, group: string, names: string, r: CharacterRecipe): CreaturePreset => ({
  id: `mon_${id}`,
  cat: 'monsters',
  group,
  names: names.split(' '),
  r,
});

export const CREATURE_PRESETS: CreaturePreset[] = [
  // ===== 陸地動物 =====
  A('cat', 'land', '小貓 貓咪 貓 喵 cat kitty', { body: 'chibi', color: 'orange', color2: 'cream', ears: 'pointy', tail: 'curl', snout: 'cat', pattern: 'stripes', extras: ['whiskers'] }),
  A('puppy', 'land', '小狗 狗狗 狗 汪 柴犬 柴柴 dog puppy shiba', { body: 'chibi', color: '#f0a04b', color2: 'cream', ears: 'pointy', tail: 'curl', snout: 'dog', pattern: 'cheeks' }),
  A('dog', 'land', '垂耳狗 米格魯 小獵犬 臘腸狗 beagle', { body: 'chibi', color: '#f5e6c8', color2: 'white', accent: 'choco', ears: 'floppy', tail: 'thin', snout: 'dog', pattern: 'patches' }),
  A('bunny', 'land', '兔子 兔兔 小白兔 兔 rabbit bunny', { body: 'chibi', color: 'white', color2: '#ffe4ec', ears: 'long', tail: 'pom', snout: 'bucktooth' }),
  A('bear', 'land', '棕熊 熊熊 小熊 熊 bear teddy', { body: 'chibi', color: 'brown', color2: 'beige', ears: 'round', snout: 'bear', build: 'chubby', pattern: 'cheeks' }),
  A('panda', 'land', '熊貓 貓熊 panda', { body: 'chibi', color: 'white', color2: 'white', accent: 'black', ears: 'round', snout: 'bear', pattern: 'mask', build: 'chubby' }),
  A('polar_bear', 'land', '北極熊 白熊 polar', { body: 'chibi', color: 'white', color2: '#e0f2fe', ears: 'tiny', snout: 'bear', build: 'chubby', accessory: 'scarf' }),
  A('fox', 'land', '狐狸 小狐狸 狐 fox', { body: 'chibi', color: '#f97316', color2: 'white', ears: 'tall', tail: 'fluffy', snout: 'cat', pattern: 'cheeks' }),
  A('wolf', 'land', '野狼 大野狼 狼 wolf', { body: 'chibi', color: 'gray', color2: 'white', ears: 'tall', tail: 'fluffy', snout: 'dog', pattern: 'cheeks', mouth: 'fangs' }),
  A('lion', 'land', '獅子 獅王 獅 lion', { body: 'chibi', color: '#fbbf24', color2: 'cream', accent: '#c2691c', ears: 'round', tail: 'tuft', snout: 'cat', extras: ['mane'] }),
  A('tiger', 'land', '老虎 小老虎 虎 tiger', { body: 'chibi', color: '#fb923c', color2: 'white', accent: '#3a2a22', ears: 'round', tail: 'thin', snout: 'cat', pattern: 'stripes', extras: ['whiskers'] }),
  A('leopard', 'land', '豹 花豹 獵豹 美洲豹 leopard cheetah', { body: 'chibi', color: '#fcd34d', color2: 'cream', accent: '#6b4423', ears: 'round', tail: 'thin', snout: 'cat', pattern: 'spots' }),
  A('monkey', 'land', '猴子 小猴 猴 猩猩 monkey', { body: 'chibi', color: '#a8672f', color2: '#fde3c0', ears: 'big', tail: 'thin', snout: 'monkey' }),
  A('koala', 'land', '無尾熊 考拉 koala', { body: 'chibi', color: 'gray', color2: 'white', ears: 'big', snout: 'bear', build: 'chubby' }),
  A('mouse', 'land', '老鼠 小老鼠 鼠 mouse rat', { body: 'chibi', color: 'silver', color2: 'white', accent: 'pink', ears: 'big', tail: 'thin', snout: 'bucktooth', build: 'slim' }),
  A('hamster', 'land', '倉鼠 鼠鼠 天竺鼠 hamster', { body: 'round', color: '#fbbf24', color2: 'white', ears: 'tiny', snout: 'bucktooth', pattern: 'cheeks' }),
  A('capybara', 'land', '水豚 卡皮巴拉 capybara', { body: 'quad', color: '#b98552', color2: '#d9b48a', ears: 'tiny', snout: 'bear', eyes: 'sleepy', build: 'chubby' }),
  A('squirrel', 'land', '松鼠 小松鼠 squirrel', { body: 'chibi', color: '#c2691c', color2: 'cream', ears: 'pointy', tail: 'fluffy', snout: 'bucktooth', pattern: 'cheeks' }),
  A('raccoon', 'land', '浣熊 小浣熊 狸貓 raccoon', { body: 'chibi', color: 'gray', color2: 'white', accent: '#3a4354', ears: 'round', tail: 'ring', snout: 'cat', pattern: 'bandit' }),
  A('red_panda', 'land', '小貓熊 小熊貓 紅熊貓 redpanda', { body: 'chibi', color: '#d9541e', color2: 'white', accent: '#7a2e12', ears: 'pointy', tail: 'ring', snout: 'bear', pattern: 'cheeks' }),
  A('pig', 'land', '小豬 豬豬 豬 pig', { body: 'chibi', color: '#f9a8c4', color2: '#fbcfe0', ears: 'side', tail: 'curly', snout: 'pig', build: 'chubby' }),
  A('cow', 'land', '乳牛 牛牛 牛 cow', { body: 'quad', color: 'white', color2: '#fbcfe0', accent: '#3a4354', ears: 'side', horns: 'small', tail: 'tuft', snout: 'muzzle', pattern: 'patches' }),
  A('sheep', 'land', '綿羊 羊咩咩 小羊 羊 sheep lamb', { body: 'quad', color: '#4a4a55', color2: 'white', ears: 'side', back: 'wool', snout: 'none' }),
  A('goat', 'land', '山羊 goat', { body: 'quad', color: 'white', color2: 'cream', ears: 'side', horns: 'small', tail: 'pom', snout: 'none', extras: ['beard'] }),
  A('deer', 'land', '小鹿 梅花鹿 麋鹿 馴鹿 鹿 deer', { body: 'quad', color: '#c98a4b', color2: 'cream', accent: '#fff7d6', ears: 'side', horns: 'antlers', tail: 'pom', snout: 'cat', pattern: 'spots' }),
  A('horse', 'land', '小馬 馬兒 馬 horse pony', { body: 'quad', color: '#b0703a', color2: '#e7c9a0', accent: '#5b3413', ears: 'pointy', tail: 'tuft', snout: 'muzzle', pattern: 'none', extras: ['mane'] }),
  A('zebra', 'land', '斑馬 zebra', { body: 'quad', color: 'white', color2: '#d5dbe6', accent: '#3a4354', ears: 'pointy', tail: 'tuft', snout: 'muzzle', pattern: 'stripes', extras: ['mane'] }),
  A('giraffe', 'land', '長頸鹿 giraffe', { body: 'quad', color: '#fcd34d', color2: '#fef3c7', accent: '#b0703a', ears: 'side', horns: 'ossicones', tail: 'tuft', snout: 'muzzle', pattern: 'spots', extras: ['long_neck'] }),
  A('elephant', 'land', '大象 小象 象 elephant', { body: 'quad', color: '#a9b8cc', color2: '#d5deea', accent: 'pink', ears: 'big', tail: 'thin', snout: 'trunk', build: 'chubby' }),
  A('rhino', 'land', '犀牛 rhino', { body: 'quad', color: '#9aa7b8', color2: '#c3ccd8', ears: 'tiny', horns: 'nose', tail: 'thin', snout: 'none', pattern: 'none', build: 'chubby' }),
  A('hippo', 'land', '河馬 hippo', { body: 'quad', color: '#b79bd0', color2: '#e3d3f0', ears: 'tiny', snout: 'muzzle', mouth: 'teeth', build: 'chubby' }),
  A('camel', 'land', '駱駝 camel', { body: 'quad', color: '#d9a066', color2: '#ecd9b0', ears: 'tiny', back: 'hump', tail: 'thin', snout: 'muzzle', eyes: 'sleepy', pattern: 'none' }),
  A('kangaroo', 'land', '袋鼠 kangaroo', { body: 'dino', color: '#c98a4b', color2: 'cream', ears: 'tall', snout: 'cat', back: 'none' }),
  A('hedgehog', 'land', '刺蝟 hedgehog', { body: 'round', color: '#f5e0c0', color2: 'cream', accent: '#8a5a2b', ears: 'tiny', snout: 'bear', back: 'spikes' }),
  A('turtle', 'land', '烏龜 海龜 龜 turtle', { body: 'quad', color: '#86d977', accent: '#3f9b4a', back: 'shell', ears: 'none', snout: 'none', eyes: 'sparkle' }),
  A('crocodile', 'land', '鱷魚 crocodile alligator', { body: 'dino', color: '#5cbf60', color2: '#d9f2b8', accent: '#2f8a3c', ears: 'eyebumps', mouth: 'teeth', back: 'spikes' }),
  A('snake', 'land', '蛇 小蛇 眼鏡蛇 snake', { body: 'serpent', color: '#7ccf5a', color2: '#e6f7b0', accent: '#3f9b4a', pattern: 'bands', snout: 'none' }),
  A('frog', 'land', '青蛙 蛙 蛙蛙 蝌蚪 frog', { body: 'round', color: '#6dd36a', color2: '#eafbd0', ears: 'eyebumps', snout: 'none', mouth: 'smile', eyes: 'big' }),
  A('dino', 'fantasy', '恐龍 小恐龍 暴龍 霸王龍 dinosaur trex', { body: 'dino', color: '#5fd08a', color2: '#fef3c7', accent: '#f97316', ears: 'none', mouth: 'fangs', back: 'spikes' }),
  A('bronto', 'fantasy', '雷龍 腕龍 長頸龍 梁龍 brontosaurus', { body: 'quad', color: '#7cb8f0', color2: '#dbeafe', ears: 'none', snout: 'none', tail: 'thick', extras: ['long_neck'] }),
  A('triceratops', 'fantasy', '三角龍 劍龍 triceratops', { body: 'quad', color: '#f0a060', color2: 'cream', accent: '#c2551c', ears: 'side', horns: 'small', tail: 'thick', snout: 'beak', back: 'spikes' }),

  // ===== 海洋生物 =====
  A('fish', 'sea', '小魚 魚兒 魚 金魚 fish', { body: 'fish', color: '#fb923c', color2: '#fef3c7', accent: '#f43f5e' }),
  A('clownfish', 'sea', '小丑魚 尼莫 clownfish', { body: 'fish', color: '#f97316', accent: '#3a2a22', pattern: 'bands' }),
  A('shark', 'sea', '鯊魚 大白鯊 鯊 shark', { body: 'fish', color: '#7f95ad', color2: 'white', build: 'slim', mouth: 'teeth', eyes: 'angry', extras: ['dorsal'], blush: false }),
  A('whale', 'sea', '鯨魚 藍鯨 鯨 whale', { body: 'fish', color: '#4f8fe8', color2: '#dbeafe', eyes: 'happy', extras: ['spout'] }),
  A('dolphin', 'sea', '海豚 dolphin', { body: 'fish', color: '#5bb5e8', color2: 'white', build: 'slim', snout: 'beak', extras: ['dorsal'] }),
  A('pufferfish', 'sea', '河豚 puffer', { body: 'fish', color: '#fde047', color2: 'white', accent: '#d97706', pattern: 'spots', build: 'chubby', eyes: 'big' }),
  A('octopus', 'sea', '章魚 八爪魚 octopus', { body: 'tentacle', color: '#f472b6', color2: '#fce7f3', mouth: 'open' }),
  A('squid', 'sea', '烏賊 魷魚 花枝 squid', { body: 'tentacle', color: '#fda4af', color2: 'white', ears: 'tall', mouth: 'smile' }),
  A('jellyfish', 'sea', '水母 jellyfish', { body: 'tentacle', build: 'slim', color: '#a5b4fc', color2: '#e0e7ff', eyes: 'happy' }),
  A('crab', 'sea', '螃蟹 蟹 crab', { body: 'crab', color: '#f25c4a', color2: '#fecaca' }),
  A('seal', 'sea', '海豹 海獅 海狗 seal', { body: 'round', color: '#b8c4d4', color2: 'white', ears: 'none', snout: 'dog', extras: ['whiskers'], wings: 'flipper' }),
  A('penguin', 'sea', '企鵝 penguin', { body: 'round', color: '#3d4a66', color2: 'white', ears: 'none', snout: 'beak', pattern: 'face', wings: 'flipper' }),
  A('starfish', 'sea', '海星 starfish', { body: 'star', color: '#fb8a5c', color2: '#fed7aa' }),
  A('narwhal', 'sea', '獨角鯨 一角鯨 narwhal', { body: 'fish', color: '#9cc4e8', color2: 'white', horns: 'unicorn', eyes: 'happy', extras: ['spout'] }),
  A('eel', 'sea', '鰻魚 電鰻 海蛇 eel', { body: 'serpent', color: '#5b8def', color2: '#fde047', pattern: 'spots', accent: '#fde047', snout: 'none' }),

  // ===== 鳥類 =====
  A('chick', 'bird', '小雞 雞寶寶 小鳥 鳥 chick bird', { body: 'round', color: '#fde047', color2: '#fef9c3', ears: 'none', snout: 'beak', wings: 'bird', accent: '#fbbf24' }),
  A('chicken', 'bird', '母雞 公雞 雞 chicken rooster', { body: 'round', color: 'white', color2: 'cream', ears: 'none', horns: 'comb', snout: 'beak', wings: 'bird', tail: 'fan' }),
  A('duck', 'bird', '鴨子 小鴨 鴨 鵝 duck', { body: 'round', color: '#fde047', color2: '#fef9c3', ears: 'none', snout: 'bill', wings: 'bird', accent: '#fbbf24' }),
  A('owl', 'bird', '貓頭鷹 owl', { body: 'round', color: '#a8672f', color2: '#fde3c0', accent: '#7a4a21', ears: 'pointy', snout: 'beak', pattern: 'face', eyes: 'big', wings: 'bird' }),
  A('parrot', 'bird', '鸚鵡 parrot', { body: 'round', color: '#ef4444', color2: '#fde047', accent: '#3b82f6', ears: 'none', horns: 'crest', snout: 'beak', wings: 'bird', tail: 'fan', build: 'slim' }),
  A('eagle', 'bird', '老鷹 鷹 eagle hawk', { body: 'round', color: '#8a4b22', color2: 'white', accent: '#5b3413', ears: 'none', snout: 'beak', pattern: 'face', eyes: 'angry', wings: 'bird', tail: 'fan' }),
  A('crow', 'bird', '烏鴉 crow', { body: 'round', color: 'black', ears: 'none', horns: 'crest', snout: 'beak', wings: 'bird', tail: 'fan', build: 'slim', pattern: 'none' }),
  A('peacock', 'bird', '孔雀 peacock', { body: 'round', color: '#2563eb', color2: '#93c5fd', accent: '#22c55e', ears: 'none', horns: 'crest', snout: 'beak', tail: 'fan', build: 'slim' }),

  // ===== 昆蟲與小蟲 =====
  A('bee', 'bug', '蜜蜂 小蜜蜂 蜂 bee', { body: 'round', color: '#fde047', accent: '#3a2a22', ears: 'none', horns: 'antenna', wings: 'bug', pattern: 'bands', extras: ['stinger'], build: 'slim' }),
  A('ladybug', 'bug', '瓢蟲 ladybug', { body: 'round', color: '#ef4444', accent: '#2a2a33', ears: 'none', horns: 'antenna', pattern: 'spots', build: 'slim' }),
  A('butterfly', 'bug', '蝴蝶 butterfly', { body: 'butterfly', color: '#c084fc', color2: '#fde047', accent: '#f472b6' }),
  A('caterpillar', 'bug', '毛毛蟲 蟲蟲 蟲 caterpillar worm', { body: 'serpent', build: 'chubby', color: '#84d85a', color2: '#d9f99d', horns: 'antenna', snout: 'none' }),
  A('spider', 'bug', '蜘蛛 spider', { body: 'spider', color: '#6b5b95', eyes: 'sparkle', mouth: 'fangs' }),
  A('snail', 'bug', '蝸牛 snail', { body: 'snail', color: '#fde3c0', accent: '#f59e0b' }),
  A('ant', 'bug', '螞蟻 蟻 ant', { body: 'round', color: '#7a4a21', ears: 'none', horns: 'antenna', build: 'slim', pattern: 'none' }),
  A('firefly', 'bug', '螢火蟲 firefly', { body: 'round', color: '#5a6b4a', color2: '#fde047', ears: 'none', horns: 'antenna', wings: 'bug', build: 'slim', pattern: 'cheeks' }),

  // ===== 幻想生物 =====
  A('unicorn', 'fantasy', '獨角獸 unicorn', { body: 'quad', color: 'white', color2: 'white', accent: '#f9a8d4', ears: 'pointy', horns: 'unicorn', tail: 'tuft', snout: 'none', pattern: 'none', eyes: 'sparkle', extras: ['mane'] }),
  A('pegasus', 'fantasy', '天馬 飛馬 pegasus', { body: 'quad', color: '#dbe4ff', color2: '#dbe4ff', accent: '#7aa7f5', ears: 'pointy', tail: 'tuft', snout: 'none', pattern: 'none', wings: 'bird', eyes: 'sparkle', extras: ['mane'] }),
  A('phoenix', 'fantasy', '鳳凰 火鳥 phoenix', { body: 'round', color: '#f97316', color2: '#fde047', accent: '#ef4444', ears: 'none', horns: 'crest', snout: 'beak', wings: 'bird', tail: 'fan', build: 'slim', eyes: 'sparkle' }),
  A('nine_fox', 'fantasy', '九尾狐 仙狐 kitsune', { body: 'chibi', color: 'white', color2: '#ffe4ec', accent: '#f43f5e', ears: 'tall', tail: 'fluffy', snout: 'cat', eyes: 'happy', accessory: 'fire_aura' }),
  A('yeti', 'fantasy', '雪怪 雪人怪 yeti', { body: 'chibi', color: 'white', color2: '#bae6fd', ears: 'none', snout: 'monkey', build: 'chubby', mouth: 'fangs', horns: 'small' }),
  A('mermaid_fish', 'fantasy', '神仙魚 彩虹魚 rainbowfish', { body: 'fish', color: '#c084fc', color2: '#fbcfe8', accent: '#38bdf8', pattern: 'stripes', eyes: 'sparkle' }),

  // ===== 人物職業 =====
  H('knight', '騎士 小騎士 勇者 戰士 knight', { color: '#38bdf8', color2: '#e0f2fe', hat: 'knight', outfit: 'armor', item: 'sword' }),
  H('ninja', '忍者 ninja', { color: '#334766', accent: '#ef4444', hat: 'ninja', outfit: 'belt', eyes: 'angry' }),
  H('mage', '魔法師 法師 巫師 女巫 wizard mage', { color: '#8b5cf6', color2: '#ddd6fe', hat: 'wizard', outfit: 'robe', item: 'wand', hairStyle: 'long', hair: '#f1f5f9' }),
  H('astro', '太空人 宇航員 astronaut', { color: '#f1f5f9', color2: '#cbd5e1', accent: '#f97316', hat: 'astronaut', outfit: 'suit' }),
  H('robot', '機器人 機械人 robot', { color: '#7dd3fc', color2: '#e0f2fe', accent: '#fde047', hat: 'robot', outfit: 'suit', skin: '#cbd5e1' }),
  H('archer', '弓箭手 弓手 獵人 archer', { color: '#22a05a', color2: '#bbf7d0', hat: 'hood', outfit: 'belt', item: 'bow', hair: '#b0703a' }),
  H('pirate', '海盜 船長 pirate', { color: '#ef4444', color2: '#fee2e2', hat: 'pirate', outfit: 'stripe', item: 'sword', mouth: 'teeth' }),
  H('fairy', '仙子 精靈 小仙女 fairy elf', { color: '#f9a8d4', color2: '#fce7f3', hat: 'none', outfit: 'dress', wings: 'fairy', item: 'wand', hairStyle: 'bun', hair: '#fde047', eyes: 'sparkle' }),
  H('princess', '公主 princess', { color: '#f472b6', color2: '#fce7f3', hat: 'tiara', outfit: 'dress', hairStyle: 'long', hair: '#fbbf24', eyes: 'sparkle' }),
  H('king', '國王 王子 king prince', { color: '#dc2626', color2: '#fef3c7', hat: 'crown', outfit: 'cape', hair: '#7a4a21' }),
  H('chef', '廚師 主廚 chef cook', { color: '#f8fafc', color2: '#e2e8f0', hat: 'chef', outfit: 'apron', item: 'pan', hair: '#3a2a22' }),
  H('doctor', '醫生 醫師 護士 doctor nurse', { color: '#f8fafc', color2: '#bae6fd', accent: '#38bdf8', hat: 'nurse', outfit: 'coat', hairStyle: 'bob', hair: '#3a2a22' }),
  H('police', '警察 警官 police', { color: '#2f4fa8', color2: '#bfdbfe', hat: 'police', outfit: 'belt', hair: '#3a2a22' }),
  H('firefighter', '消防員 打火英雄 firefighter', { color: '#f59e0b', color2: '#fef3c7', hat: 'fire', outfit: 'stripe', item: 'hose', hair: '#3a2a22' }),
  H('farmer', '農夫 農場主人 farmer', { color: '#60a5fa', color2: '#fef3c7', hat: 'cowboy', outfit: 'overalls', hair: '#b0703a' }),
  H('builder', '工程師 建築工人 工人 builder', { color: '#fb923c', color2: '#fef3c7', hat: 'hardhat', outfit: 'overalls', item: 'wrench', hair: '#3a2a22' }),
  H('scientist', '科學家 博士 發明家 scientist', { color: '#f8fafc', color2: '#bae6fd', hat: 'none', outfit: 'coat', item: 'flask', hairStyle: 'spiky', hair: '#cbd5e1', accessory: 'glasses' }),
  H('student', '學生 小學生 同學 student', { color: '#3b82f6', color2: '#ffffff', hat: 'grad', outfit: 'plain', item: 'book', hair: '#3a2a22' }),
  H('boy', '男孩 小男孩 男生 弟弟 哥哥 boy', { color: '#22c55e', color2: '#fef9c3', hat: 'cap', accent: '#ef4444', outfit: 'plain', hair: '#7a4a21' }),
  H('girl', '女孩 小女孩 女生 妹妹 姊姊 girl', { color: '#f472b6', color2: '#fce7f3', hat: 'none', outfit: 'dress', hairStyle: 'ponytail', hair: '#7a4a21', accessory: 'bow' }),
  H('explorer', '探險家 冒險家 explorer', { color: '#d9a066', color2: '#fef3c7', hat: 'explorer', outfit: 'belt', item: 'flag', hair: '#7a4a21' }),
  H('superhero', '超人 超級英雄 英雄 superhero', { color: '#2563eb', color2: '#fde047', accent: '#ef4444', hat: 'none', outfit: 'cape', hairStyle: 'spiky', hair: '#3a2a22', eyes: 'sparkle' }),
  H('soccer', '足球員 運動員 選手 soccer player', { color: '#ef4444', color2: '#ffffff', hat: 'none', outfit: 'stripe', item: 'ball', hairStyle: 'spiky', hair: '#3a2a22' }),
  H('grandpa', '老爺爺 爺爺 長老 村長 grandpa', { color: '#8a6d4f', color2: '#fef3c7', hat: 'none', outfit: 'robe', hairStyle: 'bald', extras: ['beard'], eyes: 'happy' }),

  // ===== 怪物與敵人（可愛不恐怖） =====
  M('slime', 'monster', '史萊姆 果凍怪 黏液怪 slime', { body: 'slime', color: '#4ade80', eyes: 'dot' }),
  M('dragon', 'monster', '噴火龍 小龍 飛龍 龍 dragon', { body: 'dino', color: '#f25c4a', color2: '#fde68a', accent: '#b91c1c', ears: 'none', horns: 'small', wings: 'bat', back: 'spikes', mouth: 'fangs' }),
  M('ghost', 'monster', '幽靈 鬼 小鬼 阿飄 ghost', { body: 'ghost', color: '#f1f5f9', mouth: 'open' }),
  M('bat', 'monster', '蝙蝠 bat', { body: 'round', color: '#7c5cc4', color2: '#ddd6fe', accent: '#5b3fa0', ears: 'tall', wings: 'bat', mouth: 'fangs', build: 'slim' }),
  M('goblin', 'monster', '哥布林 小妖怪 妖精 goblin', { body: 'chibi', color: '#86c95a', color2: '#d9f2b8', ears: 'side', mouth: 'fangs', eyes: 'angry', accessory: 'headband' }),
  M('alien', 'monster', '外星人 外星怪 alien', { body: 'chibi', color: '#5eead4', color2: '#ccfbf1', accent: '#f472b6', ears: 'none', horns: 'antenna', eyes: 'big', build: 'slim', blush: false }),
  M('devil', 'monster', '小惡魔 惡魔 魔王 大魔王 devil demon', { body: 'chibi', color: '#e0457b', color2: '#fbcfe8', accent: '#7e1d4b', ears: 'side', horns: 'devil', wings: 'bat', tail: 'thin', mouth: 'fangs', eyes: 'angry' }),
  M('cyclops', 'monster', '獨眼怪 獨眼巨人 cyclops', { body: 'round', color: '#a3e635', color2: '#ecfccb', ears: 'none', horns: 'small', eyes: 'cyclops', mouth: 'teeth', pattern: 'none', blush: false }),
  M('yeti', 'monster', '冰怪 冰魔 ice monster', { body: 'chibi', color: '#bae6fd', color2: 'white', ears: 'none', horns: 'small', snout: 'monkey', build: 'chubby', mouth: 'fangs', eyes: 'angry' }),
  M('fire_spirit', 'monster', '火精靈 火焰怪 火怪 fire spirit', { body: 'slime', color: '#fb923c', accent: '#fde047', horns: 'crest', eyes: 'angry', mouth: 'open', accessory: 'fire_aura' }),
  M('ice_slime', 'monster', '冰史萊姆 冰精靈 ice slime', { body: 'slime', color: '#7dd3fc', eyes: 'sparkle', accessory: 'ice_aura' }),
  M('king_slime', 'monster', '史萊姆王 slime king boss', { body: 'slime', color: '#a78bfa', eyes: 'angry', mouth: 'teeth', accessory: 'crown' }),
  M('kraken', 'monster', '海怪 大章魚怪 kraken', { body: 'tentacle', color: '#8b5cf6', color2: '#ddd6fe', eyes: 'angry', mouth: 'fangs', horns: 'small' }),
  M('wolfman', 'monster', '狼人 werewolf', { body: 'chibi', color: '#6b7280', color2: '#e5e7eb', ears: 'tall', tail: 'fluffy', snout: 'dog', eyes: 'angry', mouth: 'fangs', build: 'chubby' }),
  M('witch', 'monster', '壞女巫 巫婆 witch', { body: 'human', color: '#6d28d9', color2: '#ddd6fe', accent: '#22c55e', hat: 'wizard', outfit: 'robe', item: 'flask', hairStyle: 'long', hair: '#16a34a', mouth: 'teeth', skin: '#d9f2b8' }),
  M('robot_boss', 'monster', '機器魔王 壞機器人 robot boss', { body: 'human', color: '#64748b', color2: '#94a3b8', accent: '#ef4444', hat: 'robot', outfit: 'armor', skin: '#94a3b8' }),
];

const PRESET_BY_ID = new Map(CREATURE_PRESETS.map((p) => [p.id, p]));
const PRESET_BY_NAME = new Map<string, CreaturePreset>();
for (const preset of CREATURE_PRESETS) {
  PRESET_BY_NAME.set(preset.id.replace(/^(ani|hero|mon)_/, ''), preset);
  for (const name of preset.names) {
    if (!PRESET_BY_NAME.has(name.toLowerCase())) PRESET_BY_NAME.set(name.toLowerCase(), preset);
  }
}

export function getPresetById(id: string): CreaturePreset | undefined {
  return PRESET_BY_ID.get(id);
}

/** 以 id、英文名或中文名找物種（給配方的 base 欄位使用） */
export function findPreset(key: string): CreaturePreset | undefined {
  const t = key.trim().toLowerCase();
  return PRESET_BY_ID.get(t) || PRESET_BY_NAME.get(t) || PRESET_BY_NAME.get(t.replace(/^(ani|hero|mon)_/, ''));
}

registerPresetLookup((key) => findPreset(key)?.r ?? null);
