--!strict
-- هوية الواجهة: كحلي ليلي، رمل، وأخضر "زوال الخطر".
local rgb = Color3.fromRGB
local GOTHAM = "rbxasset://fonts/families/GothamSSm.json"
return {
	Background = rgb(12, 16, 22),
	Surface = rgb(22, 28, 36),
	Raised = rgb(34, 42, 52),
	Line = rgb(62, 72, 84),
	Text = rgb(240, 236, 226),
	Muted = rgb(160, 166, 172),
	Sand = rgb(226, 190, 128),
	Green = rgb(70, 196, 130),
	Red = rgb(224, 84, 68),
	Amber = rgb(236, 176, 70),
	Blue = rgb(88, 150, 226),
	Regular = Font.new(GOTHAM, Enum.FontWeight.Medium),
	Bold = Font.new(GOTHAM, Enum.FontWeight.Bold),
	Heavy = Font.new(GOTHAM, Enum.FontWeight.Heavy),
	Fast = TweenInfo.new(0.16, Enum.EasingStyle.Quad, Enum.EasingDirection.Out),
	Smooth = TweenInfo.new(0.32, Enum.EasingStyle.Quint, Enum.EasingDirection.Out),
}
