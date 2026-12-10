"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckSquare, Plus, CheckCircle2, Circle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input, Label, Select, Textarea } from "@/components/ui/primitives";
import { formatDateShort } from "@/lib/utils";
import type { ClientRecord, TaskRecord, TaskStatus } from "@/types/domain";

export function TasksManager({
  initialTasks,
  clients,
}: {
  initialTasks: TaskRecord[];
  clients: ClientRecord[];
}) {
  const router = useRouter();
  const [tasks, setTasks] = useState(initialTasks);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [clientId, setClientId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          description: description || null,
          client_id: clientId || null,
          due_date: dueDate || null,
        }),
      });
      const data = await res.json();
      if (res.ok && data.task) {
        const matchedClient = clients.find((c) => c.id === clientId);
        setTasks((prev) => [
          { ...data.task, client_name: matchedClient?.full_name || null },
          ...prev,
        ]);
        setTitle("");
        setDescription("");
        setClientId("");
        setDueDate("");
        router.refresh();
      }
    } finally {
      setSaving(false);
    }
  }

  async function toggleTask(task: TaskRecord) {
    const nextStatus: TaskStatus =
      task.status === "COMPLETED" ? "PENDING" : "COMPLETED";
    setTasks((prev) =>
      prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t))
    );
    await fetch("/api/tasks", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: task.id, status: nextStatus }),
    });
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Follow-up Tasks
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Stay ahead of leasing office rate checks, tour confirmations, and application follow-ups.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>New Follow-up Task</CardTitle>
            <CardDescription>Assign a due date and optional client</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <Label htmlFor="t_title">Task Title *</Label>
                <Input
                  id="t_title"
                  required
                  placeholder="Call leasing desk to verify February specials"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="t_client">Linked Client</Label>
                <Select
                  id="t_client"
                  value={clientId}
                  onChange={(e) => setClientId(e.target.value)}
                >
                  <option value="">General desk task</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.full_name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="t_due">Due Date</Label>
                <Input
                  id="t_due"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="t_desc">Notes</Label>
                <Textarea
                  id="t_desc"
                  rows={2}
                  placeholder="Check A1 floor plan garage availability..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
              <Button type="submit" className="w-full" disabled={saving}>
                <Plus className="h-4 w-4" />
                {saving ? "Adding..." : "Create Task"}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Task Queue ({tasks.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {tasks.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500">
                <CheckSquare className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                No tasks yet. Create your first follow-up reminder on the left.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {tasks.map((task) => {
                  const done = task.status === "COMPLETED";
                  return (
                    <li
                      key={task.id}
                      className="py-3.5 first:pt-0 last:pb-0 flex items-start justify-between gap-3"
                    >
                      <button
                        type="button"
                        onClick={() => toggleTask(task)}
                        className="mt-0.5 text-slate-500 hover:text-teal-800"
                        aria-label="Toggle task complete"
                      >
                        {done ? (
                          <CheckCircle2 className="h-5 w-5 text-emerald-700" />
                        ) : (
                          <Circle className="h-5 w-5" />
                        )}
                      </button>
                      <div className="flex-1">
                        <p
                          className={
                            done
                              ? "text-sm line-through text-slate-400"
                              : "text-sm font-semibold text-slate-900"
                          }
                        >
                          {task.title}
                        </p>
                        {task.description ? (
                          <p className="mt-0.5 text-xs text-slate-600">
                            {task.description}
                          </p>
                        ) : null}
                        {task.client_id && task.client_name ? (
                          <Link
                            href={`/dashboard/clients/${task.client_id}`}
                            className="mt-1 inline-block text-xs font-medium text-teal-800 hover:underline"
                          >
                            Client: {task.client_name}
                          </Link>
                        ) : null}
                      </div>
                      <Badge variant={done ? "teal" : "amber"}>
                        {task.due_date ? formatDateShort(task.due_date) : task.status}
                      </Badge>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
