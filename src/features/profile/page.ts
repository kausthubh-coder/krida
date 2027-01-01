import { lazyPage } from "../../ui/lazyPage";

export const Profile = lazyPage(() => import("./Profile").then((m) => m.ProfilePage));
export const VisitorProfile = lazyPage(() => import("./Profile").then((m) => m.VisitorPage));
