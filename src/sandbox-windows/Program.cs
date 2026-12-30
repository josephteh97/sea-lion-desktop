// Runs a command so that it cannot change anything outside folders labelled for low-integrity use.
// Usage: sealion-sandbox.exe <program> [arguments, passed on exactly as written]
// Compiled with the C# 5 compiler that ships with Windows; see scripts/build-sandbox.mjs.
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

static class Program
{
    const uint TokenAccess = 0x0002 | 0x0001 | 0x0008 | 0x0080; // duplicate, assign, query, adjust default
    const uint DisableMaxPrivilege = 0x1, LuaToken = 0x4;
    const int TokenIntegrityLevel = 25;
    const uint CreateSuspended = 0x4, CreateNoWindow = 0x08000000;
    const uint KillOnJobClose = 0x2000, DieOnUnhandledException = 0x400;

    [StructLayout(LayoutKind.Sequential)] struct SidAndAttributes { public IntPtr Sid; public uint Attributes; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct StartupInfo
    {
        public int Size; public string Reserved, Desktop, Title;
        public int X, Y, XSize, YSize, XChars, YChars, Fill, Flags;
        public short ShowWindow, Reserved2; public IntPtr Reserved3, Input, Output, Error;
    }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr Process, Thread; public int ProcessId, ThreadId; }
    [StructLayout(LayoutKind.Sequential)]
    struct JobLimits
    {
        public long ProcessTime, JobTime; public uint Flags; public UIntPtr MinWorkingSet, MaxWorkingSet;
        public uint ActiveProcesses; public UIntPtr Affinity; public uint Priority, Scheduling;
        public ulong IoA, IoB, IoC, IoD, IoE, IoF; public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob;
    }

    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int which);
    [DllImport("kernel32.dll")] static extern IntPtr GetCommandLineW();
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateJobObjectW(IntPtr attributes, IntPtr name);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref JobLimits info, int size);
    [DllImport("kernel32.dll", SetLastError = true, EntryPoint = "SetInformationJobObject")] static extern bool SetJobUi(IntPtr job, int kind, ref uint info, int size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError = true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError = true)] static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool CreateRestrictedToken(IntPtr token, uint flags, uint a, IntPtr b, uint c, IntPtr d, uint e, IntPtr f, out IntPtr result);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool ConvertStringSidToSidW(string text, out IntPtr sid);
    [DllImport("advapi32.dll")] static extern int GetLengthSid(IntPtr sid);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetTokenInformation(IntPtr token, int kind, ref SidAndAttributes info, int size);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcessAsUserW(IntPtr token, string application, System.Text.StringBuilder commandLine, IntPtr a, IntPtr b, bool inherit,
        uint flags, IntPtr environment, string directory, ref StartupInfo startup, out ProcessInfo process);

    static void Check(bool ok, string step) { if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error(), step); }

    /// Everything after our own name, untouched, so that quoting survives.
    static string Rest()
    {
        string line = Marshal.PtrToStringUni(GetCommandLineW());
        int i = 0;
        if (line.StartsWith("\"")) i = line.IndexOf('"', 1) + 1;
        else while (i < line.Length && line[i] != ' ') i++;
        return line.Substring(i).TrimStart();
    }

    static IntPtr Inheritable(int which)
    {
        IntPtr handle = GetStdHandle(which);
        SetHandleInformation(handle, 1, 1);
        return handle;
    }

    static int Main()
    {
        try
        {
            string command = Rest();
            if (command.Length == 0) { Console.Error.WriteLine("usage: sealion-sandbox <program> [arguments]"); return 125; }

            IntPtr own, token, sid;
            Check(OpenProcessToken(GetCurrentProcess(), TokenAccess, out own), "OpenProcessToken");
            // Also drops administrator rights, in case the app itself was started with them.
            Check(CreateRestrictedToken(own, DisableMaxPrivilege | LuaToken, 0, IntPtr.Zero, 0, IntPtr.Zero, 0, IntPtr.Zero, out token), "CreateRestrictedToken");
            Check(ConvertStringSidToSidW("S-1-16-4096", out sid), "ConvertStringSidToSid"); // low integrity
            SidAndAttributes label = new SidAndAttributes { Sid = sid, Attributes = 0x20 };
            Check(SetTokenInformation(token, TokenIntegrityLevel, ref label, Marshal.SizeOf(label) + GetLengthSid(sid)), "SetTokenInformation");

            // Closing the job, which also happens if this program is killed, ends every process in it.
            IntPtr job = CreateJobObjectW(IntPtr.Zero, IntPtr.Zero);
            JobLimits limits = new JobLimits { Flags = KillOnJobClose | DieOnUnhandledException };
            Check(SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(limits)), "SetInformationJobObject");
            uint ui = 0xFF; // no clipboard, no handles of other programs, no logoff, no settings changes
            Check(SetJobUi(job, 4, ref ui, 4), "SetInformationJobObject UI");

            StartupInfo startup = new StartupInfo { Flags = 0x100, Input = Inheritable(-10), Output = Inheritable(-11), Error = Inheritable(-12) };
            startup.Size = Marshal.SizeOf(startup);
            ProcessInfo process;
            Check(CreateProcessAsUserW(token, null, new System.Text.StringBuilder(command), IntPtr.Zero, IntPtr.Zero, true,
                CreateSuspended | CreateNoWindow, IntPtr.Zero, null, ref startup, out process), "CreateProcessAsUser");
            if (!AssignProcessToJobObject(job, process.Process))
            {
                int error = Marshal.GetLastWin32Error();
                TerminateProcess(process.Process, 125);
                throw new Win32Exception(error, "AssignProcessToJobObject");
            }
            ResumeThread(process.Thread);
            WaitForSingleObject(process.Process, 0xFFFFFFFF);
            uint code;
            Check(GetExitCodeProcess(process.Process, out code), "GetExitCodeProcess");
            return unchecked((int)code);
        }
        catch (Win32Exception error)
        {
            Console.Error.WriteLine("sandbox: " + error.Message + " failed with code " + error.NativeErrorCode);
            return 125;
        }
    }
}
