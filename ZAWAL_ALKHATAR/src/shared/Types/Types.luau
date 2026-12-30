--!strict
-- أنواع البيانات المشتركة بين الخادم والعميل.

export type Transaction = { title: string, amount: number, balance: number, day: number, clock: number }
export type OwnedVehicle = {
	id: string,
	model: string,
	fuel: number,
	plate: string,
	dirt: number,
	seatbelt: boolean?,
}
export type Message = { from: string, text: string, day: number, clock: number, read: boolean }
export type Alarm = { hour: number, enabled: boolean }
export type Photo = {
	place: string,
	day: number,
	clock: number,
	x: number,
	y: number,
	z: number,
	lx: number,
	ly: number,
	lz: number,
}

export type StoryData = {
	chapter: number,
	step: number,
	flags: { [string]: any },
	completed: { [string]: boolean },
	endings: { [string]: boolean },
	finished: boolean,
}

export type Profile = {
	version: number,
	money: number,
	rank: number,
	xp: number,
	discipline: number,
	reputation: number,
	needs: { energy: number, hunger: number },
	clock: { day: number, hour: number },
	outfit: string,
	story: StoryData,
	transactions: { Transaction },
	vehicles: { OwnedVehicle },
	activeVehicle: string,
	homes: {
		owned: { string },
		current: string,
		furniture: { [string]: string },
		states: { [string]: string },
	},
	inventory: { [string]: number },
	relationships: { [string]: number },
	memories: { [string]: { string } },
	medals: { string },
	service: {
		shifts: number,
		wins: number,
		losses: number,
		leaveBalance: number,
		leaveUntil: number,
		retired: boolean,
		lastSalaryDay: number,
	},
	phone: {
		messages: { Message },
		alarms: { Alarm },
		photos: { Photo },
		news: { { title: string, body: string, day: number } },
	},
	settings: { [string]: any },
	world: { damaged: { [string]: boolean }, brokenPower: { [string]: boolean } },
}

export type SubtitleLine = { at: number, duration: number, speaker: string?, text: string }
export type Shot = { from: CFrame, to: CFrame?, duration: number, fov: number?, fovTo: number? }

export type DialogueOption = { text: string, next: string?, effects: { any }?, condition: any? }
export type DialogueNode = {
	speaker: string,
	text: string,
	next: string?,
	options: { DialogueOption }?,
	effects: { any }?,
}
export type Dialogue = { start: string, nodes: { [string]: DialogueNode } }

return {}
