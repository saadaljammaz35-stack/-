--!strict
-- الأزرار الافتراضية للكيبورد ويد التحكم. اللمس له أزرار على الشاشة تُنشأ في InputController.

local K = Enum.KeyCode

return {
	Back = { Enum.KeyCode.Backspace, Enum.KeyCode.ButtonB },
	Interact = { K.E, K.ButtonX },
	Phone = { K.P, K.ButtonSelect },
	Sprint = { K.LeftShift, K.ButtonL3 },
	Crouch = { K.C, K.ButtonB },
	Skip = { K.Space, K.ButtonY },
	Engine = { K.G, K.DPadUp },
	Lights = { K.L, K.DPadDown },
	SignalLeft = { K.Q, K.DPadLeft },
	SignalRight = { K.R, K.DPadRight },
	Horn = { K.H, K.ButtonR3 },
	Seatbelt = { K.B, K.ButtonB },
	Windows = { K.V, K.ButtonA },
	VehicleCamera = { K.T, K.ButtonY },
	Handbrake = { K.Space, K.ButtonR1 },
	ExitVehicle = { K.F, K.ButtonX },
}
