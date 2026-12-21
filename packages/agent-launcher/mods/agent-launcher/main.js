// agent-launcher: Claude spaces and tabs from workspace profiles. One mod, several views (props.role):
//   (none)          the dialog (cmd+N, `mod.open`): New space (a space or tab per profile, "Custom…", a blank
//                   space) and Profiles (edit the workspace's profiles), dialog.js; props.view picks one
//   custom-folder   "Custom…": plain Claude in a folder you pick
//   launch          "New agent tab" with options (cmd+shift+T), also Handover's dialog
//   bin-list        the bin ("Bin…" in the palette)
//   bin-delete      deleting a binned space, with what extensions remove along with it
//   service         a block 0 px tall, always in the layout: the bin, the home space, Handover, and the commands
// Other mods extend it (extensions.js, EXTENSIONS.md): ticket-workspaces asks a ticket profile's Jira key and
// prepares its workspace.
import { View } from "gpui-kit";
import { props } from "herdr";
import { LauncherDialog } from "./dialog.js";
import { SpaceFolder } from "./custom-folder.js";
import { LaunchAgent } from "./launch.js";
import { BinList } from "./bin-list.js";
import { BinDelete } from "./bin-delete.js";
import { Service } from "./service.js";

const ROLES = { "custom-folder": SpaceFolder, launch: LaunchAgent, "bin-list": BinList, "bin-delete": BinDelete, service: Service };

export default class AgentLauncher extends View {
  init(p, cx) {
    this.part = new (ROLES[props()?.role] ?? LauncherDialog)();
    this.part.init(p, cx);
  }
  render(cx) { return this.part.render(cx); }
}
