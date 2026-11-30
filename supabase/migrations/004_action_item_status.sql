-- Action item status: todo | in_progress | blocked | done (done stays in sync with status = 'done').
alter table action_items add column status text not null default 'todo';
update action_items set status = 'done' where done;

-- Optional start date (due = end date). Empty = a one-day item on its due date.
alter table action_items add column start_date date;
