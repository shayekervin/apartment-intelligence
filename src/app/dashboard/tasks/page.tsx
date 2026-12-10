import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { listClients, listTasks } from "@/lib/services/crm";
import { TasksManager } from "@/components/dashboard/tasks-manager";

export default async function TasksPage() {
  const { authUserId } = await requireAgentSession();
  const [tasks, clients] = await Promise.all([
    listTasks(authUserId),
    listClients(authUserId),
  ]);
  return <TasksManager initialTasks={tasks} clients={clients} />;
}
