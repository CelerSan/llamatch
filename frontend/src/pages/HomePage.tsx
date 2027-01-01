import { Navigate, useParams } from "react-router";
import Spinner from "../components/ui/Spinner.tsx";
import { homePath } from "../workspaces/paths.ts";
import { useWorkspaces } from "../workspaces/workspacesContext.ts";
import NewChatPage from "./NewChatPage.tsx";

/** A new conversation in the workspace of the address (/w/:workspaceId). "/" and unknown
 * workspaces lead to the active one. */
export default function HomePage() {
  const { workspaceId } = useParams();
  const { active, isLoading } = useWorkspaces();
  if (isLoading) {
    return (
      <div className="flex justify-center py-10">
        <Spinner size={32} />
      </div>
    );
  }
  if (active && active.id !== workspaceId) return <Navigate to={homePath(active.id)} replace />;
  // A fresh page for each workspace: its default model and switches.
  return <NewChatPage key={active?.id} workspace={active} />;
}
