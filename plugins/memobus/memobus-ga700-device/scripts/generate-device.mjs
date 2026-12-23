import { writeFileSync } from "node:fs";
import path from "node:path";
import { buildGa700Device } from "./build-device.mjs";

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const item = argv[i];
    if (item === "--source" || item === "--output") {
      const value = argv[++i];
      if (!value) throw new Error("Missing value for " + item);
      args[item.slice(2)] = value;
    } else if (item === "--help" || item === "-h") {
      args.help = true;
    } else {
      throw new Error("Unknown argument " + item);
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log(
    "用法: node scripts/generate-device.mjs --source <CN_GA700目录> [--output <文件>]",
  );
  process.exit(0);
}
const sourceDir = args.source ?? process.env.GA700_SOURCE_DIR;
if (!sourceDir) {
  console.error(
    "缺少数据源目录。请传 --source <CN_GA700目录> 或设置环境变量 GA700_SOURCE_DIR。",
  );
  process.exit(1);
}
const output =
  args.output ?? path.resolve(import.meta.dirname, "..", "ga700.device.json");
const { device, stats } = buildGa700Device(path.resolve(sourceDir));
writeFileSync(output, JSON.stringify(device, null, 2) + "\n", "utf8");
console.log(
  `[ga700] -> ${output}\n` +
    `[ga700] 主表=${stats.mainRegisters} 补充新增=${stats.supplementAdded} 通信=${stats.commRegisters}\n` +
    `[ga700] 寄存器总数=${stats.totalRegisters} 文档=${stats.totalDocs}（寄存器文档 ${stats.registerDocs}） ` +
    `大小=${(stats.bytes / 1024 / 1024).toFixed(2)} MiB`,
);
