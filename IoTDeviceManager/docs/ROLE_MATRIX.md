# Role & Permission Matrix

IoTDeviceManager is **deny by default**. Every API endpoint, aggregate count, export, download, command, MQTT console action, and SignalR group subscription evaluates **permission + resource scope** together.

## Built-In System Roles

| Module | Actions | Super Admin | Admin | Operator | Technician | Viewer |
| --- | --- | :---: | :---: | :---: | :---: | :---: |
| `users` | View, Create, Edit, Archive, Assign | All | All (in scope, no escalation) | — | — | — |
| `roles` | View, Create, Edit, Archive | All | View | — | — | — |
| `sites` | View, Create, Edit, Archive | All | View, Edit | View | View | View |
| `brokers` | View, Create, Edit, Archive, Connect, ManageCredentials | All | View, Create, Edit, Connect | View | View, Connect | — |
| `devices` | View, Create, Edit, Archive, Assign | All | All (in scope) | View | View, Create, Edit | View |
| `telemetry` | View, Export | All | View, Export | View | View | View |
| `reports` | View, Edit, Export | All | All | View, Edit | View | View |
| `commands` | View, Start, Stop, ResetFault | All | View | View, Start, Stop, ResetFault | View | View |
| `mqtt_console` | View, Subscribe, TestPublish | All | View, Subscribe | — | View, Subscribe, TestPublish | — |
| `simulators` | View, Create, Edit, Start, Stop | All | — | — | — | — |
| `settings` | View, Edit | All | View | — | — | — |
| `audit` | View, Export | All | View | — | View | — |

## Security Invariants

1. **Direct device grants** never leak unrelated devices sharing the same broker.
2. **Unassigned records** (`SiteId == null`) are visible only to authorized Super Admins.
3. **Last active Super Admin** cannot be deleted, archived, disabled, or demoted.
4. **Privilege escalation blocked**: Non-Super-Admins cannot assign Super Admin or grant permissions/scopes beyond their own authority.
5. **Immediate revocation**: Disabling a user, changing roles, updating device assignments, or revoking a session immediately evicts active SignalR connections.
6. **Built-in roles** cannot be archived; custom roles in use cannot be archived until reassigned.
